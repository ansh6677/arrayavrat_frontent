import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { CartService, CartItem, linePrice } from '../core/cart.service';
import { CouponService } from '../core/coupon.service';
import { DeliveryService } from '../core/delivery.service';
import {
  DELIVERY_SLOTS, DeliverySlot, defaultSlotChoice, isoDate, niceDay, slotAvailable, waLink
} from '../core/farm';
import { burstFrom } from '../core/confetti';
import { CouponListComponent } from '../shared/coupon-list.component';
import { IconComponent } from '../shared/icon.component';
import { ProductImage } from '../shared/product-image';

@Component({
  selector: 'app-cart',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, CouponListComponent, IconComponent],
  template: `
    <div class="container page-head">
      <span class="eyebrow">Your cart</span>
      <h1>Review your <span class="hl">order</span></h1>
      <p>Set your quantities, pick a delivery slot — Morning 6–10 AM or Evening 6–10 PM — and send the entire order in one WhatsApp message. Confirmed within 30 minutes.</p>
    </div>

    <section class="section" style="padding-top: 24px;">
      <div class="container">
        @if (cart.items().length === 0) {
          <div class="card empty">
            <div class="empty-ic"><app-icon name="cart" [size]="30" /></div>
            <h3>Your cart is empty</h3>
            <p class="muted">Head to the products page and add some fresh dairy.</p>
            <a routerLink="/products" class="btn btn-primary mt">Browse products</a>
          </div>
        } @else {
          <div class="cart-grid">
            <!-- ============ items ============ -->
            <div>
              @for (i of cart.items(); track i.key) {
                <div class="citem">
                  <div class="citem-media">
                    <img [src]="img.src(i.product)" [alt]="i.product.name"
                         loading="lazy" (error)="img.failed(i.product)" />
                  </div>
                  <div class="citem-body">
                    <div class="citem-name">
                      {{ i.product.name }}
                      @if (i.variant) { <span class="pack-tag">{{ i.variant.label }}</span> }
                    </div>
                    <div class="muted citem-rate">
                      ₹{{ price(i) | number: '1.0-2' }} / {{ i.variant?.label || i.product.unit }}
                    </div>
                    <div class="qty">
                      <button type="button" (click)="dec(i)" [attr.aria-label]="'Less ' + i.product.name">
                        <app-icon name="minus" [size]="14" [stroke]="2.6" />
                      </button>
                      <span>
                        {{ i.qty | number: '1.0-2' }}
                        @if (i.variant) { × {{ i.variant.label }} } @else { {{ i.product.unit }} }
                      </span>
                      <button type="button" (click)="inc(i)" [attr.aria-label]="'More ' + i.product.name">
                        <app-icon name="plus" [size]="14" [stroke]="2.6" />
                      </button>
                    </div>
                  </div>
                  <div class="citem-end">
                    <div class="citem-total">₹{{ i.qty * price(i) | number: '1.0-2' }}</div>
                    <button class="btn btn-danger btn-sm" (click)="cart.remove(i.key)">Remove</button>
                  </div>
                </div>
              }
              <div class="right">
                <button class="btn btn-ghost btn-sm" (click)="cart.clear()">Clear cart</button>
                <a routerLink="/products" class="btn btn-outline btn-sm">+ Add more items</a>
              </div>
            </div>

            <!-- ============ summary ============ -->
            <div class="card summary">
              <h3>Order summary</h3>
              <div class="srow"><span class="muted">Items</span><b>{{ cart.count() }}</b></div>
              <div class="srow"><span class="muted">Subtotal</span><b>₹{{ cart.total() | number: '1.0-2' }}</b></div>

              <!-- ===== coupon code ===== -->
              @if (coupons.applied(); as c) {
                <div class="srow cp-on" [class.cp-waiting]="!coupons.meetsMinimum()">
                  <span><app-icon name="tag" [size]="14" /> {{ c.code }} · {{ c.percentOff }}% off</span>
                  <b>− ₹{{ coupons.discount() | number: '1.0-2' }}</b>
                </div>
                @if (!coupons.meetsMinimum()) {
                  <p class="cp-short">
                    Add ₹{{ coupons.shortfall() | number: '1.0-2' }} more to use this coupon
                    (minimum order ₹{{ c.minOrderAmount | number: '1.0-0' }}).
                  </p>
                }
                <button type="button" class="cp-remove" (click)="removeCoupon()">Remove coupon</button>
              } @else {
                <div class="cp-row">
                  <input name="ccode" [(ngModel)]="couponCode" (keyup.enter)="applyCoupon($event)"
                         placeholder="Have a coupon code?" aria-label="Coupon code"
                         autocapitalize="characters" autocomplete="off" spellcheck="false" />
                  <button type="button" class="btn btn-outline btn-sm" (click)="applyCoupon($event)" [disabled]="checking">
                    @if (checking) { <span class="spinner"></span> } Apply
                  </button>
                </div>
                @if (couponError) { <p class="cp-msg">{{ couponError }}</p> }
              }

              <!-- Every running code, with the gap to the ones not yet unlocked. -->
              <app-coupon-list />

              @if (coupons.nextUnlock(); as next) {
                <p class="cp-nudge">
                  <app-icon name="percent" [size]="13" />
                  Add ₹{{ coupons.gapFor(next) | number: '1.0-2' }} more and {{ next.code }} saves you
                  ₹{{ coupons.savingAtMinimum(next) | number: '1.0-2' }}.
                </p>
              }

              @if (delivery.charges()) {
                <div class="srow">
                  <span class="muted"><app-icon name="truck" [size]="14" /> Delivery</span>
                  @if (delivery.isFree()) {
                    <b class="free">FREE <s>₹{{ delivery.info().deliveryCharge | number: '1.0-2' }}</s></b>
                  } @else {
                    <b>₹{{ delivery.fee() | number: '1.0-2' }}</b>
                  }
                </div>
                @if (delivery.gap() > 0) {
                  <div class="dv-bar"><i [style.width.%]="delivery.progress() * 100"></i></div>
                  <p class="dv-gap">
                    Add ₹{{ delivery.gap() | number: '1.0-2' }} more and delivery is free.
                  </p>
                } @else if (delivery.isFree() && cart.total() > 0) {
                  <p class="dv-won">Free delivery unlocked.</p>
                }
                @if (delivery.info().deliveryNote) {
                  <p class="dv-note">{{ delivery.info().deliveryNote }}</p>
                }
              }

              <div class="srow total"><span>Total</span><b>₹{{ payable() | number: '1.0-2' }}</b></div>

              <!-- ===== delivery schedule (two rounds a day) ===== -->
              <div class="field mt">
                <label for="sdate">Delivery date <span class="req">*</span></label>
                <input id="sdate" type="date" name="sdate" [(ngModel)]="slotDate"
                       [min]="today" (ngModelChange)="onDateChange()" />
              </div>
              <div class="field">
                <label>Delivery slot <span class="req">*</span></label>
                <div class="slot-row" role="radiogroup" aria-label="Delivery slot">
                  @for (s of slots; track s.key) {
                    <button type="button" class="slot"
                            [class.on]="slotKey === s.key"
                            [disabled]="!slotOk(s)"
                            [attr.aria-checked]="slotKey === s.key"
                            role="radio"
                            (click)="slotKey = s.key">
                      <b>{{ s.label }}</b>
                      <span>{{ s.window }}</span>
                    </button>
                  }
                </div>
                @if (todaySelected() && !slotOk(slots[0])) {
                  <p class="slot-hint">Today's morning round is closed — pick the evening slot or tomorrow.</p>
                }
              </div>

              <div class="field">
                <label>Your name <span class="req">*</span></label>
                <input name="cname" [(ngModel)]="name" placeholder="e.g. Ramesh Kumar" />
              </div>
              <div class="field">
                <label>Mobile number <span class="req">*</span></label>
                <input name="cphone" type="tel" [(ngModel)]="phone" placeholder="10-digit WhatsApp number" />
              </div>
              <div class="field">
                <label>Delivery address <span class="req">*</span></label>
                <textarea name="caddr" [(ngModel)]="address" placeholder="House, street, area…" rows="2"></textarea>
              </div>
              <div class="field">
                <label>Note (optional)</label>
                <input name="cnote" [(ngModel)]="note" placeholder="e.g. deliver before 7 AM" />
              </div>

              @if (formError) { <div class="alert alert-error">{{ formError }}</div> }
              @if (auth.isCustomer()) {
                <button class="btn btn-wa btn-block" (click)="orderOnWhatsApp()">
                  <app-icon name="whatsapp" [size]="18" />
                  Order on WhatsApp — ₹{{ coupons.payable() | number: '1.0-2' }}
                </button>
                <p class="muted shint">Tapping the button opens WhatsApp with your full order pre-filled — just hit send.</p>
              } @else {
                <!-- Orders need a customer account, so every order is tied to a known khata. -->
                <button class="btn btn-primary btn-block" (click)="goLogin()">
                  <app-icon name="user" [size]="18" /> Login to place order
                </button>
                <p class="muted shint">
                  Order karne ke liye login zaroori hai. Naye customer?
                  <a routerLink="/register" [queryParams]="{ returnUrl: '/cart' }"><b>Account banayein</b></a>
                  — aapka cart saved rahega.
                </p>
              }
            </div>
          </div>
        }
      </div>
    </section>
  `,
  styles: [`
    .empty { text-align: center; padding: 60px 24px; max-width: 520px; margin: 0 auto; }
    .empty-ic {
      width: 74px; height: 74px; border-radius: 50%; margin: 0 auto 16px;
      display: grid; place-items: center;
      background: var(--leaf-soft); border: 1px solid var(--line-soft); color: var(--gold-2);
    }
    .cart-grid { display: grid; grid-template-columns: 1.4fr 0.9fr; gap: 26px; align-items: start; }
    .citem {
      display: grid; grid-template-columns: 84px 1fr auto; gap: 16px; align-items: center;
      background: var(--surface); border: 1px solid var(--line-soft); border-radius: var(--radius);
      padding: 14px 16px; margin-bottom: 12px;
    }
    .citem-media {
      width: 100%; aspect-ratio: 1; border-radius: 12px; overflow: hidden;
      background: radial-gradient(120% 100% at 50% 45%, #1B170F 0%, #0E0C07 100%);
      border: 1px solid var(--line-soft);
    }
    .citem-media img { width: 100%; height: 100%; object-fit: contain; }
    .citem-name { font-weight: 700; color: var(--ivory); }
    .citem-rate { font-size: 0.85rem; margin: 2px 0 8px; }
    .pack-tag {
      display: inline-block; margin-left: 7px; padding: 1px 9px; border-radius: 999px;
      font-size: 0.7rem; font-weight: 800; letter-spacing: 0.04em;
      background: var(--ghee-soft); color: var(--gold-2); border: 1px solid var(--line);
    }
    .qty { display: inline-flex; align-items: center; gap: 4px; border: 1.5px solid var(--line-soft); border-radius: 999px; padding: 3px; background: #100E08; }
    .qty button {
      width: 28px; height: 28px; border-radius: 50%; border: none; cursor: pointer;
      background: var(--gold-grad); color: #171307;
      display: grid; place-items: center; line-height: 1;
    }
    .qty button:hover { filter: brightness(1.1); }
    .qty span { min-width: 72px; text-align: center; font-weight: 700; font-size: 0.88rem; color: var(--ivory); }
    .citem-end { text-align: right; display: flex; flex-direction: column; gap: 8px; align-items: flex-end; }
    .citem-total { font-family: var(--font-display); font-size: 1.2rem; color: var(--gold-2); }
    .summary { position: sticky; top: 96px; }
    .srow { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px dashed var(--line-soft); }
    .srow.total { border-bottom: none; font-family: var(--font-display); font-size: 1.25rem; }
    .srow.total b { color: var(--gold-2); }
    .shint { font-size: 0.8rem; margin-top: 10px; text-align: center; }

    /* ---------- coupon ---------- */
    .cp-row { display: flex; gap: 8px; padding: 12px 0 4px; }
    .cp-row input {
      flex: 1; min-width: 0; height: 40px;
      text-transform: uppercase; letter-spacing: 0.1em; font-weight: 700;
    }
    .cp-row input::placeholder { text-transform: none; letter-spacing: normal; font-weight: 400; }
    .cp-row .btn { flex: none; }
    .cp-msg { font-size: 0.8rem; color: var(--danger); margin: 2px 0 6px; }
    .free { color: var(--ok); }
    .free s { color: var(--muted); font-weight: 400; margin-left: 6px; font-size: 0.8rem; }
    .dv-bar { height: 5px; border-radius: 999px; background: rgba(255, 255, 255, 0.07); overflow: hidden; margin: 2px 0 6px; }
    .dv-bar i { display: block; height: 100%; border-radius: 999px; background: var(--gold-grad); transition: width 0.3s ease; }
    .dv-gap { font-size: 0.78rem; color: var(--gold-2); margin: 0 0 8px; }
    .dv-won { font-size: 0.78rem; color: var(--ok); margin: 0 0 8px; }
    .dv-note { font-size: 0.75rem; color: var(--muted); margin: 0 0 8px; line-height: 1.5; }
    .cp-nudge {
      display: flex; align-items: center; gap: 7px;
      font-size: 0.78rem; line-height: 1.5; color: var(--gold-2);
      background: var(--ghee-soft); border: 1px dashed var(--line);
      border-radius: 10px; padding: 8px 11px; margin: 0 0 10px;
    }
    .cp-short { font-size: 0.78rem; color: var(--gold-2); margin: 4px 0 2px; line-height: 1.5; }
    .cp-waiting span, .cp-waiting b { opacity: 0.55; }
    .cp-on span { display: inline-flex; align-items: center; gap: 6px; color: var(--gold-2); font-weight: 700; }
    .cp-on b { color: var(--ok); }
    .cp-remove {
      background: none; border: none; cursor: pointer; padding: 4px 0 8px;
      font-family: var(--font-body); font-size: 0.78rem; color: var(--muted);
      text-decoration: underline dotted; text-underline-offset: 3px;
    }
    .cp-remove:hover { color: var(--danger); }

    /* ---------- delivery slot picker ---------- */
    .slot-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .slot {
      display: flex; flex-direction: column; align-items: center; gap: 2px;
      padding: 11px 10px; cursor: pointer;
      background: #100E08; color: var(--ivory);
      border: 1.5px solid var(--line-soft); border-radius: 12px;
      font-family: var(--font-body); transition: border-color 0.15s ease, background 0.15s ease;
    }
    .slot b { font-size: 0.94rem; }
    .slot span { font-size: 0.78rem; color: var(--muted); }
    .slot:hover:not(:disabled) { border-color: var(--gold-2); }
    .slot.on {
      background: var(--gold-grad); border-color: transparent; color: #171307;
      box-shadow: var(--shadow-sm);
    }
    .slot.on span { color: #3A3013; }
    .slot:disabled { opacity: 0.42; cursor: not-allowed; }
    .slot-hint { font-size: 0.78rem; color: var(--clay); margin-top: 8px; }
    @media (max-width: 860px) {
      .cart-grid { grid-template-columns: 1fr; }
      .summary { position: static; }
      .citem { grid-template-columns: 68px 1fr; }
      .citem-end { grid-column: 1 / -1; flex-direction: row; justify-content: space-between; align-items: center; }
    }
  `]
})
export class CartComponent implements OnInit {
  cart = inject(CartService);
  coupons = inject(CouponService);
  delivery = inject(DeliveryService);
  private api = inject(ApiService);
  auth = inject(AuthService);
  private router = inject(Router);
  img = new ProductImage();

  /* ---- coupon ---- */
  couponCode = '';
  couponError = '';
  checking = false;

  ngOnInit() {
    // Needed so a code applied on a previous visit can be checked against the
    // campaigns that are actually still running.
    this.coupons.loadOffers();
    this.delivery.load();
    this.prefillFromAccount();
  }

  /** A signed-in customer should not have to type their own details again. */
  private prefillFromAccount() {
    if (!this.auth.isCustomer()) return;
    const u = this.auth.user();
    if (u) {
      this.name = this.name || u.name || '';
      this.phone = this.phone || u.phone || '';
    }
    this.api.getMe().subscribe({
      next: me => {
        if (!this.address.trim() && me.address) this.address = me.address;
      },
      error: () => { /* the form still works by hand */ }
    });
  }

  goLogin() {
    this.router.navigate(['/login'], { queryParams: { returnUrl: '/cart' } });
  }

  /**
   * Verified on the server before it is stored, so the figure that ends up in
   * the WhatsApp message is always one the farm will honour.
   */
  /** What the customer actually pays: items, less the coupon, plus delivery. */
  payable(): number {
    return Math.round((this.coupons.payable() + this.delivery.fee()) * 100) / 100;
  }

  applyCoupon(ev?: Event) {
    // Captured now, not in the callback: the browser clears currentTarget once
    // the event finishes dispatching, so by the time the check comes back it
    // would be null and the burst would start from the middle of the screen.
    const from = ev?.currentTarget as Element | undefined;
    const code = this.couponCode.trim().toUpperCase();
    this.couponError = '';
    if (!code) { this.couponError = 'Enter a coupon code first.'; return; }
    if (this.cart.items().length === 0) { this.couponError = 'Add something to your cart first.'; return; }

    this.checking = true;
    this.api.validateCoupon(code, this.cart.total()).subscribe({
      next: res => {
        this.checking = false;
        if (!res.valid) { this.couponError = res.message; return; }
        this.coupons.apply({
          code: res.code, title: res.title || code, percentOff: res.percentOff,
          minOrderAmount: res.minOrderAmount || 0
        });
        this.couponCode = '';
        burstFrom(from);
      },
      error: () => {
        this.checking = false;
        this.couponError = 'Could not check that code. Please check your connection and try again.';
      }
    });
  }

  removeCoupon() {
    this.coupons.clear();
    this.couponError = '';
  }

  name = '';
  phone = '';
  address = '';
  formError = '';
  note = '';

  /* ---- delivery schedule: two rounds a day, 6–10 AM and 6–10 PM ---- */
  slots = DELIVERY_SLOTS;
  today = isoDate();
  slotDate = defaultSlotChoice().date;
  slotKey: DeliverySlot['key'] = defaultSlotChoice().slot;

  todaySelected(): boolean {
    return this.slotDate === this.today;
  }

  /** A slot is bookable if its cutoff for the chosen day hasn't passed. */
  slotOk(s: DeliverySlot): boolean {
    return slotAvailable(this.slotDate, s.key);
  }

  /**
   * Keep the selection valid when the date moves: e.g. today after 9 AM the
   * morning round is closed, so the choice hops to the first open slot.
   */
  onDateChange() {
    if (this.slotDate < this.today) this.slotDate = this.today;
    const chosen = this.slots.find(s => s.key === this.slotKey);
    if (!chosen || !this.slotOk(chosen)) {
      const open = this.slots.find(s => this.slotOk(s));
      if (open) {
        this.slotKey = open.key;
      } else {
        // Both of today's rounds are done — roll to tomorrow morning.
        const next = defaultSlotChoice();
        this.slotDate = next.date;
        this.slotKey = next.slot;
      }
    }
  }

  price(i: CartItem): number { return linePrice(i); }

  /** Packs step in whole numbers; loose products keep the 0.5 step. */
  private step(i: CartItem): number { return i.variant ? 1 : 0.5; }

  inc(i: CartItem) {
    this.cart.setQty(i.key, i.qty + this.step(i));
  }

  dec(i: CartItem) {
    const step = this.step(i);
    this.cart.setQty(i.key, Math.max(step, i.qty - step));
  }

  orderOnWhatsApp() {
    const items = this.cart.items();
    if (items.length === 0) return;
    if (!this.auth.isCustomer()) { this.goLogin(); return; }

    // The farm needs all three to deliver — no anonymous orders.
    this.formError = '';
    if (!this.name.trim() || !this.address.trim() || !this.phone.trim()) {
      this.formError = 'Please fill in your name, mobile number and delivery address.';
      return;
    }
    const digits = this.phone.replace(/\D/g, '');
    if (digits.length !== 10) {
      this.formError = 'Please enter a valid 10-digit mobile number.';
      return;
    }

    const slot = this.slots.find(s => s.key === this.slotKey);
    if (!slot || !this.slotOk(slot)) {
      this.formError = 'Please pick an available delivery slot (Morning 6–10 AM or Evening 6–10 PM).';
      return;
    }

    const lines: string[] = ['I want to order:', ''];
    items.forEach((i, idx) => {
      const unit = linePrice(i);
      const lineTotal = Math.round(i.qty * unit * 100) / 100;
      const measure = i.variant ? `${i.qty} × ${i.variant.label}` : `${i.qty} ${i.product.unit}`;
      lines.push(`${idx + 1}) ${i.product.name}`);
      lines.push(`    ${measure} × ₹${unit} = ₹${lineTotal}`);
    });
    lines.push('');
    const coupon = this.coupons.applied();
    lines.push(`Subtotal: ₹${this.cart.total()}`);
    // Only when it actually took money off: a coupon sitting below its minimum
    // would otherwise be announced as "-₹0" on an order it did nothing for.
    if (coupon && this.coupons.discount() > 0) {
      lines.push(`Coupon ${coupon.code} (${coupon.percentOff}% off): -₹${this.coupons.discount()}`);
    }
    // Stated either way: "delivery free" in writing is worth more to the
    // customer than a line they have to notice is missing. Labelled "charge"
    // because the slot line below also starts with the word Delivery.
    if (this.delivery.charges()) {
      lines.push(`Delivery charge: ${this.delivery.fee() > 0 ? '₹' + this.delivery.fee() : 'FREE'}`);
    }
    lines.push(`Total: ₹${this.payable()}`);
    lines.push(`Delivery slot: ${slot.label} (${slot.window}) — ${niceDay(this.slotDate)}`);
    lines.push(`Name: ${this.name.trim()}`);
    lines.push(`Mobile: ${digits}`);
    lines.push(`Address: ${this.address.trim()}`);
    if (this.note.trim()) lines.push(`Note: ${this.note.trim()}`);
    lines.push('');
    lines.push('Please confirm my order.');

    // Opened first: a popup blocker treats a window opened after an async call
    // as unsolicited, and the order matters more than the counter.
    window.open(waLink(lines.join('\n')), '_blank');
    if (coupon) {
      this.api.markCouponUsed(coupon.code).subscribe({ error: () => { /* counter only */ } });
    }
  }
}
