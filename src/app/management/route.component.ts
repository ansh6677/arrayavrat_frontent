import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ConfirmService } from '../core/confirm.service';
import { ToastService } from '../core/toast.service';
import { sellablePacks } from '../core/cart.service';
import { isoDate, newRequestId } from '../core/farm';
import { DailyEntry, Product, ProductVariant, UserInfo } from '../core/models';
import { IconComponent } from '../shared/icon.component';

/** Note stamped on every entry this page creates — how Undo finds its own entries. */
const ROUTE_NOTE = 'Delivery route';
const NO_LANDMARK = 'Landmark nahi';

interface PlanItem {
  product: Product;
  pack: ProductVariant | null;
  /** Packs when pack is set, otherwise base units (litre, kg…). 0 = skip today. */
  qty: number;
}

interface Stop {
  customer: UserInfo;
  items: PlanItem[];
}

interface Group {
  landmark: string;
  stops: Stop[];
}

/**
 * Delivery route sheet: today's round, grouped by landmark.
 *
 * Every active customer with "usual products" set becomes a stop, pre-filled
 * with their usual quantities. The delivery person ticks a stop and its daily
 * entries are written to the khata on the spot (on credit). Quantities can be
 * changed before ticking for a day that differs from usual, and a tick made by
 * mistake can be undone.
 *
 * A stop counts as delivered when the customer already has any purchase entry
 * on that date — so an entry made from the customer page is not doubled here.
 */
@Component({
  selector: 'app-route',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IconComponent],
  template: `
    <h2>Delivery Route</h2>
    <p class="mgmt-sub">
      Aaj ka round, landmark ke hisaab se. Customer ko saaman dete hi tick karein — entry khate mein turant ban jaati hai.
    </p>

    <div class="panel rt-top">
      <div class="rt-date field">
        <label for="rdate">Date</label>
        <input id="rdate" type="date" name="rdate" [(ngModel)]="date" (ngModelChange)="loadEntries()" />
      </div>
      <div class="rt-progress">
        <div class="rt-count"><b>{{ doneCount() }}</b> / {{ totalStops() }} delivered</div>
        <div class="rt-bar"><i [style.width.%]="totalStops() ? (doneCount() / totalStops()) * 100 : 0"></i></div>
      </div>
      @if (loadOut().length > 0) {
        <div class="rt-load">
          <span class="rt-load-h">Aaj ka load</span>
          @for (l of loadOut(); track l.label) {
            <span class="rt-load-i"><b>{{ l.amount }}</b> {{ l.label }}</span>
          }
        </div>
      }
    </div>

    @if (loading) {
      <div class="skeleton" style="height: 320px;"></div>
    } @else if (groups().length === 0) {
      <div class="panel">
        <p class="muted">
          Route ke liye koi customer nahi hai. Customer ke "Usual products" set karein
          (Customers → customer → Edit customer), tab wo yahan apne aap aa jaayenge.
        </p>
      </div>
    } @else {
      <div class="rt-filters">
        <div class="rt-chips">
          <button type="button" class="chip" [class.on]="landmark === ''" (click)="landmark = ''">
            All ({{ doneCount() }}/{{ totalStops() }})
          </button>
          @for (g of groups(); track g.landmark) {
            <button type="button" class="chip" [class.on]="landmark === g.landmark" (click)="landmark = g.landmark">
              {{ g.landmark }} ({{ doneIn(g) }}/{{ g.stops.length }})
            </button>
          }
        </div>
        <label class="rt-hide">
          <input type="checkbox" [(ngModel)]="hideDone" name="hideDone" /> Delivered chhupayein
        </label>
      </div>

      @for (g of shownGroups(); track g.landmark) {
        <section class="rt-group">
          <header class="rt-gh">
            <span><app-icon name="pin" [size]="16" /> {{ g.landmark }}</span>
            <span class="rt-gh-c" [class.all]="doneIn(g) === g.stops.length">{{ doneIn(g) }}/{{ g.stops.length }}</span>
          </header>

          @for (s of visibleStops(g); track s.customer.id) {
            <div class="rt-stop" [class.done]="isDone(s)">
              <button type="button" class="rt-tick" [disabled]="!canTick() || isDone(s) || busy[s.customer.id] || !hasQty(s)"
                      (click)="deliver(s)"
                      [attr.aria-label]="isDone(s) ? s.customer.name + ' delivered' : 'Mark ' + s.customer.name + ' delivered'">
                @if (busy[s.customer.id]) { <span class="spinner"></span> }
                @else if (isDone(s)) { <app-icon name="check" [size]="20" [stroke]="3" /> }
              </button>

              <div class="rt-main">
                <div class="rt-name">
                  <a [routerLink]="['/management/panel/customers', s.customer.id]">{{ s.customer.name }}</a>
                  @if (s.customer.address) { <span class="rt-addr">{{ s.customer.address }}</span> }
                </div>

                @if (isDone(s)) {
                  <div class="rt-items">
                    @for (e of entriesOf(s); track e.id) {
                      <span class="rt-chip-done">{{ e.productName }} · {{ entryLabel(e) }}</span>
                    }
                  </div>
                } @else {
                  <div class="rt-items">
                    @for (it of s.items; track it.product.id) {
                      <span class="rt-item" [class.zero]="it.qty === 0">
                        <span class="rt-pn">{{ it.product.name }}</span>
                        @if (canTick()) {
                          <span class="rt-step">
                            <button type="button" (click)="bump(it, -1)" [attr.aria-label]="'Less ' + it.product.name">−</button>
                            <span>{{ qtyLabel(it) }}</span>
                            <button type="button" (click)="bump(it, 1)" [attr.aria-label]="'More ' + it.product.name">+</button>
                          </span>
                        } @else {
                          <span class="rt-q">{{ qtyLabel(it) }}</span>
                        }
                      </span>
                    }
                  </div>
                }
              </div>

              <div class="rt-end">
                @if (isDone(s)) {
                  <span class="rt-amt">₹{{ doneTotal(s) | number: '1.0-2' }}</span>
                  @if (canTick() && routeEntriesOf(s).length > 0) {
                    <button type="button" class="btn btn-ghost btn-sm" (click)="undo(s)" [disabled]="busy[s.customer.id]">Undo</button>
                  } @else if (routeEntriesOf(s).length === 0) {
                    <span class="rt-src" title="Entry customer page se daali gayi thi">Entry pehle se</span>
                  }
                } @else {
                  <span class="rt-amt muted">₹{{ planTotal(s) | number: '1.0-2' }}</span>
                }
              </div>
            </div>
          }
        </section>
      }

      @if (unplanned().length > 0) {
        <p class="muted rt-unplanned">
          {{ unplanned().length }} active {{ unplanned().length === 1 ? 'customer ke' : 'customers ke' }}
          "Usual products" set nahi hain, isliye wo route mein nahi hain.
          <a routerLink="/management/panel/customers">Customers</a> mein jaakar set karein.
        </p>
      }
    }
  `,
  styles: [`
    .rt-top { display: flex; gap: 18px; align-items: flex-end; flex-wrap: wrap; }
    .rt-date { margin: 0; min-width: 170px; }
    .rt-progress { flex: 1 1 220px; }
    .rt-count { margin-bottom: 6px; }
    .rt-count b { font-size: 1.3rem; color: var(--gold-2); }
    .rt-bar { height: 8px; border-radius: 999px; background: rgba(255, 255, 255, 0.07); overflow: hidden; }
    .rt-bar i { display: block; height: 100%; background: var(--gold-grad); transition: width 0.3s ease; }
    .rt-load { flex: 1 1 100%; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .rt-load-h { font-size: 0.72rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); }
    .rt-load-i { border: 1px solid var(--line-soft); border-radius: 8px; padding: 3px 10px; font-size: 0.9rem; }
    .rt-load-i b { color: var(--gold-2); }

    .rt-filters { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
    .rt-chips { display: flex; gap: 8px; flex-wrap: wrap; }
    .rt-hide { display: inline-flex; gap: 7px; align-items: center; color: var(--muted); cursor: pointer; font-size: 0.92rem; white-space: nowrap; }

    .rt-group { background: var(--surface); border: 1px solid var(--line-soft); border-radius: var(--radius); margin-bottom: 16px; overflow: hidden; }
    .rt-gh {
      display: flex; justify-content: space-between; align-items: center;
      padding: 12px 16px; background: var(--coal-2); border-bottom: 1px solid var(--line-soft);
      color: var(--gold-2); font-weight: 600;
    }
    .rt-gh span { display: inline-flex; gap: 7px; align-items: center; }
    .rt-gh-c { font-size: 0.85rem; color: var(--muted); font-weight: 500; }
    .rt-gh-c.all { color: var(--ok); }

    .rt-stop {
      display: grid; grid-template-columns: auto 1fr auto; gap: 14px; align-items: center;
      padding: 12px 16px; border-bottom: 1px dashed var(--line-soft);
    }
    .rt-stop:last-child { border-bottom: none; }
    .rt-stop.done { background: var(--ok-soft); }

    .rt-tick {
      width: 42px; height: 42px; border-radius: 12px; cursor: pointer; flex: none;
      border: 2px solid var(--gold); background: transparent; color: #171307;
      display: grid; place-items: center;
    }
    .rt-tick:hover:not(:disabled) { background: var(--leaf-soft); }
    .rt-tick:disabled { cursor: default; }
    .rt-stop.done .rt-tick { background: var(--ok); border-color: var(--ok); }
    .rt-tick:disabled:not(.rt-stop.done .rt-tick) { opacity: 0.45; }

    .rt-main { min-width: 0; }
    .rt-name { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; margin-bottom: 6px; }
    .rt-name a { color: var(--ink); font-weight: 600; text-decoration: none; }
    .rt-name a:hover { color: var(--gold-2); }
    .rt-addr { font-size: 0.82rem; color: var(--muted); }
    .rt-items { display: flex; flex-wrap: wrap; gap: 6px; }
    .rt-item {
      display: inline-flex; align-items: center; gap: 8px;
      border: 1px solid var(--line-soft); border-radius: 10px; padding: 3px 4px 3px 10px; font-size: 0.88rem;
    }
    .rt-item.zero { opacity: 0.45; text-decoration: line-through; }
    .rt-pn { white-space: nowrap; }
    .rt-step { display: inline-flex; align-items: center; background: var(--coal-2); border-radius: 8px; }
    .rt-step button {
      width: 28px; height: 28px; border: none; background: transparent; color: var(--gold-2);
      font-size: 1.05rem; font-weight: 700; cursor: pointer;
    }
    .rt-step span { min-width: 52px; text-align: center; font-weight: 600; font-size: 0.85rem; }
    .rt-q { font-weight: 600; padding-right: 6px; }
    .rt-chip-done { font-size: 0.85rem; color: var(--ok); border: 1px solid var(--ok-soft); border-radius: 8px; padding: 2px 8px; }

    .rt-end { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
    .rt-amt { font-weight: 700; white-space: nowrap; }
    .rt-src { font-size: 0.75rem; color: var(--muted); }
    .rt-unplanned { margin-top: 8px; }
    .rt-unplanned a { color: var(--gold-2); }

    @media (max-width: 560px) {
      .rt-chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; width: 100%; padding-bottom: 2px; }
      .rt-chips::-webkit-scrollbar { display: none; }
      .rt-chips .chip { flex: none; }
      .rt-stop { grid-template-columns: auto 1fr; padding: 12px; gap: 12px; }
      .rt-end { grid-column: 2; flex-direction: row; justify-content: space-between; align-items: center; }
      .rt-tick { width: 46px; height: 46px; align-self: start; }
    }
  `]
})
export class RouteComponent implements OnInit {
  private api = inject(ApiService);
  auth = inject(AuthService);
  private toast = inject(ToastService);
  private confirm = inject(ConfirmService);

  date = isoDate();
  loading = true;
  landmark = '';
  hideDone = false;

  /** Every planned stop, built once from the customers' usual products. */
  private stops: Stop[] = [];
  private customers: UserInfo[] = [];
  /** The chosen date's purchase entries, by customer id. */
  private entries = new Map<string, DailyEntry[]>();

  busy: Record<string, boolean> = {};

  ngOnInit() {
    let pending = 2;
    let products: Product[] = [];
    const ready = () => {
      if (--pending > 0) return;
      this.buildStops(products);
      this.loadEntries();
    };
    this.api.getCustomers().subscribe({
      next: list => { this.customers = list.filter(c => c.active); ready(); },
      error: () => { this.loading = false; this.toast.error('Customers load nahi hue.'); }
    });
    this.api.getAdminProducts().subscribe({
      next: list => { products = list; ready(); },
      error: () => { this.loading = false; this.toast.error('Products load nahi hue.'); }
    });
  }

  /** One stop per active customer with usual products, quantities pre-filled. */
  private buildStops(products: Product[]) {
    const byId = new Map(products.map(p => [p.id!, p]));
    this.stops = [];
    for (const c of this.customers) {
      const items: PlanItem[] = [];
      for (const id of c.preferredProductIds || []) {
        const p = byId.get(id);
        if (!p || !p.available || p.comingSoon) continue;
        // Same rule as the daily-entry sheet: a packed product uses its first pack.
        const pack = sellablePacks(p)[0] || null;
        if (p.variants?.length && !pack) continue; // every pack sold out
        items.push({ product: p, pack, qty: c.preferredQuantities?.[id] || 1 });
      }
      if (items.length > 0) this.stops.push({ customer: c, items });
    }
  }

  loadEntries() {
    if (!this.date) return;
    this.loading = true;
    this.api.getEntries({ from: this.date, to: this.date }).subscribe({
      next: list => {
        this.entries = new Map();
        for (const e of list) {
          if (e.oldDue) continue;
          const arr = this.entries.get(e.customerId) || [];
          arr.push(e);
          this.entries.set(e.customerId, arr);
        }
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.toast.error('Is din ki entries load nahi hui.');
      }
    });
  }

  // ---------------- grouping ----------------

  groups(): Group[] {
    const map = new Map<string, Group>();
    for (const s of this.stops) {
      const raw = (s.customer.landmark || '').trim();
      const key = raw ? raw.toLowerCase() : '';
      const g = map.get(key) || { landmark: raw || NO_LANDMARK, stops: [] };
      g.stops.push(s);
      map.set(key, g);
    }
    const list = [...map.entries()]
      .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
      .map(([, g]) => g);
    list.forEach(g => g.stops.sort((a, b) => a.customer.name.localeCompare(b.customer.name)));
    return list;
  }

  shownGroups(): Group[] {
    return this.groups()
      .filter(g => !this.landmark || g.landmark === this.landmark)
      .filter(g => this.visibleStops(g).length > 0);
  }

  visibleStops(g: Group): Stop[] {
    return this.hideDone ? g.stops.filter(s => !this.isDone(s)) : g.stops;
  }

  unplanned(): UserInfo[] {
    const planned = new Set(this.stops.map(s => s.customer.id));
    return this.customers.filter(c => !planned.has(c.id));
  }

  // ---------------- status ----------------

  entriesOf(s: Stop): DailyEntry[] { return this.entries.get(s.customer.id) || []; }
  routeEntriesOf(s: Stop): DailyEntry[] { return this.entriesOf(s).filter(e => e.note === ROUTE_NOTE); }
  isDone(s: Stop): boolean { return this.entriesOf(s).length > 0; }
  doneIn(g: Group): number { return g.stops.filter(s => this.isDone(s)).length; }
  totalStops(): number { return this.stops.length; }
  doneCount(): number { return this.stops.filter(s => this.isDone(s)).length; }
  hasQty(s: Stop): boolean { return s.items.some(i => i.qty > 0); }
  canTick(): boolean { return this.auth.canEditCustomers(); }

  doneTotal(s: Stop): number {
    return Math.round(this.entriesOf(s).reduce((t, e) => t + e.total, 0) * 100) / 100;
  }

  planTotal(s: Stop): number {
    return Math.round(s.items.reduce((t, i) => t + i.qty * (i.pack ? i.pack.price : i.product.price), 0) * 100) / 100;
  }

  // ---------------- labels ----------------

  qtyLabel(it: PlanItem): string {
    return it.pack ? `${it.qty} × ${it.pack.label}` : `${it.qty} ${this.unit(it.product.unit)}`;
  }

  entryLabel(e: DailyEntry): string {
    return e.packLabel ? `${e.packCount} × ${e.packLabel}` : `${e.quantity} ${this.unit(e.unit)}`;
  }

  private unit(u?: string): string {
    const map: Record<string, string> = { Litre: 'L', Kg: 'kg', Gram: 'g', Piece: 'pc', Packet: 'pkt' };
    return u ? (map[u] || u) : '';
  }

  /** What to load on the vehicle: every pending stop's items added up. */
  loadOut(): { label: string; amount: string }[] {
    const sums = new Map<string, { label: string; qty: number; pack: boolean; unit: string }>();
    for (const s of this.stops) {
      if (this.isDone(s)) continue;
      for (const it of s.items) {
        if (it.qty <= 0) continue;
        const key = it.product.id + '|' + (it.pack?.label || '');
        const label = it.pack ? `${it.product.name} (${it.pack.label})` : it.product.name;
        const cur = sums.get(key) || { label, qty: 0, pack: !!it.pack, unit: this.unit(it.product.unit) };
        cur.qty += it.qty;
        sums.set(key, cur);
      }
    }
    return [...sums.values()].map(v => ({
      label: v.label,
      amount: v.pack ? `${v.qty} ×` : `${Math.round(v.qty * 100) / 100} ${v.unit}`
    }));
  }

  // ---------------- actions ----------------

  /** Packs move by one, loose quantity by half a unit. 0 skips the item today. */
  bump(it: PlanItem, dir: number) {
    const step = it.pack ? 1 : 0.5;
    it.qty = Math.max(0, Math.round((it.qty + dir * step) * 100) / 100);
  }

  deliver(s: Stop) {
    const id = s.customer.id;
    if (this.busy[id] || this.isDone(s)) return;
    const items = s.items
      .filter(i => i.qty > 0)
      .map(i => ({ productId: i.product.id!, quantity: i.qty, packLabel: i.pack?.label }));
    if (items.length === 0) return;

    this.busy[id] = true;
    this.api.addEntriesBulk({
      customerId: id,
      from: this.date,
      to: this.date,
      note: ROUTE_NOTE,
      items,
      requestId: newRequestId()
    }).subscribe({
      next: res => {
        this.toast.success(`${s.customer.name}: ₹${res.totalAmount} khate mein jud gaya.`);
        this.refreshCustomer(s);
      },
      error: err => {
        this.busy[id] = false;
        this.toast.error(err?.error?.error || `${s.customer.name} ki entry save nahi hui. Dobara try karein.`);
      }
    });
  }

  async undo(s: Stop) {
    const mine = this.routeEntriesOf(s);
    if (mine.length === 0) return;
    const total = mine.reduce((t, e) => t + e.total, 0);
    const ok = await this.confirm.ask({
      title: `${s.customer.name} ki delivery hatayein?`,
      message: `Is din ki route wali ${mine.length} ${mine.length === 1 ? 'entry' : 'entries'} (₹${total.toFixed(2)}) khate se hat jaayengi.`,
      confirmLabel: 'Haan, hatayein',
      danger: true
    });
    if (!ok) return;
    const id = s.customer.id;
    this.busy[id] = true;
    this.api.deleteEntriesBulk(mine.map(e => e.id!)).subscribe({
      next: () => {
        this.toast.info(`${s.customer.name}: delivery hata di.`);
        this.refreshCustomer(s);
      },
      error: err => {
        this.busy[id] = false;
        this.toast.error(err?.error?.error || 'Undo nahi hua. Dobara try karein.');
      }
    });
  }

  /** Re-reads just this customer's entries for the date. */
  private refreshCustomer(s: Stop) {
    const id = s.customer.id;
    this.api.getEntries({ customerId: id, from: this.date, to: this.date }).subscribe({
      next: list => {
        const mine = list.filter(e => !e.oldDue);
        if (mine.length) this.entries.set(id, mine);
        else this.entries.delete(id);
        this.busy[id] = false;
      },
      error: () => {
        this.busy[id] = false;
        this.loadEntries();
      }
    });
  }
}
