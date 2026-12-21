import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { ApiService } from '../core/api.service';
import { CartService, cartKey, sellablePacks } from '../core/cart.service';
import { FARM } from '../core/farm';
import { Product, ProductVariant } from '../core/models';
import { IconComponent } from '../shared/icon.component';
import { ProductImage } from '../shared/product-image';

/**
 * Home page = the shop. A quick-commerce style grid (Blinkit / Amazon):
 * search, category chips, compact product cards with an ADD button that turns
 * into a − qty + stepper, and a floating "View cart" bar. At least two cards
 * sit in a row even on the narrowest phone.
 *
 * The farm's story (hero, why-us, founders, FAQ) lives on the About page.
 */
@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, IconComponent],
  template: `
    <section class="shop">
      <div class="container">
        <!-- Delivery promise + search -->
        <div class="shop-top">
          <div class="promise">
            <span class="promise-ic"><app-icon name="truck" [size]="18" /></span>
            <div>
              <b>Fresh delivery in 2 hours of milking</b>
              <span>Morning 6–10 AM · Evening 6–10 PM</span>
            </div>
          </div>
          <div class="s-box">
            <app-icon name="search" [size]="17" [stroke]="2" />
            <input name="q" [(ngModel)]="q" placeholder="Search milk, ghee, paneer…" aria-label="Search products" />
            @if (q) {
              <button type="button" class="s-clear" (click)="q = ''" aria-label="Clear search">
                <app-icon name="close" [size]="14" [stroke]="2.2" />
              </button>
            }
          </div>
        </div>

        <!-- Category chips (sticky while scrolling) -->
        <div class="cats" role="tablist" aria-label="Categories">
          <button type="button" class="cat" [class.on]="category === 'All'" (click)="category = 'All'">All</button>
          @for (c of categories; track c) {
            <button type="button" class="cat" [class.on]="category === c" (click)="category = c">{{ c }}</button>
          }
        </div>

        @if (loading) {
          <div class="grid">
            @for (s of [1, 2, 3, 4, 5, 6, 7, 8]; track s) { <div class="skeleton sk"></div> }
          </div>
        } @else if (error) {
          <div class="alert alert-error">{{ error }}</div>
        } @else if (visible().length === 0) {
          <p class="muted empty">
            No products found@if (q) { for “{{ q }}” }.
            <button type="button" class="link-btn" (click)="q = ''; category = 'All'">Show all</button>
          </p>
        } @else {
          <div class="grid">
            @for (p of visible(); track p.id) {
              <article class="pc" [class.off]="!p.available">
                <div class="pc-img">
                  <img [src]="img.src(p)" [alt]="p.name" loading="lazy" (error)="img.failed(p)" />
                  @if (!p.available) { <span class="pc-tag">Out of stock</span> }
                </div>

                <div class="pc-body">
                  <span class="pc-cat">{{ p.category }}</span>
                  <h3 class="pc-name" [title]="p.name">{{ p.name }}</h3>

                  @if (packsOf(p).length > 1) {
                    <div class="packs" role="radiogroup" [attr.aria-label]="'Pack size for ' + p.name">
                      @for (v of packsOf(p); track v.label) {
                        <button type="button" class="pk" [class.on]="packOf(p)?.label === v.label"
                                role="radio" [attr.aria-checked]="packOf(p)?.label === v.label"
                                (click)="pick[p.id!] = v.label">{{ v.label }}</button>
                      }
                    </div>
                  } @else {
                    <span class="pc-unit">{{ packOf(p)?.label || ('1 ' + p.unit) }}</span>
                  }

                  <div class="pc-foot">
                    <span class="price">₹{{ priceOf(p) | number: '1.0-0' }}</span>
                    @if (!p.available) {
                      <button type="button" class="add" disabled>ADD</button>
                    } @else if (inCart(p) > 0) {
                      <div class="stepper" [attr.aria-label]="'Quantity of ' + p.name">
                        <button type="button" (click)="dec(p)" [attr.aria-label]="'Less ' + p.name">−</button>
                        <span>{{ inCart(p) | number: '1.0-2' }}</span>
                        <button type="button" (click)="inc(p)" [attr.aria-label]="'More ' + p.name">+</button>
                      </div>
                    } @else {
                      <button type="button" class="add" (click)="inc(p)">ADD</button>
                    }
                  </div>
                </div>
              </article>
            }
          </div>
        }

        <p class="about-link muted">
          {{ farm.name }} — {{ farm.tagline2 }} <a routerLink="/about">Our story →</a>
        </p>
      </div>
    </section>

    <!-- Floating cart bar -->
    @if (cart.count() > 0) {
      <a routerLink="/cart" class="cart-bar">
        <span class="cb-left">
          <app-icon name="cart" [size]="18" />
          <span>
            <b>{{ cart.count() }} {{ cart.count() === 1 ? 'item' : 'items' }}</b>
            <small>₹{{ cart.total() | number: '1.0-2' }}</small>
          </span>
        </span>
        <span class="cb-right">View cart <app-icon name="arrow-right" [size]="16" /></span>
      </a>
    }
  `,
  styles: [`
    .shop { padding: 18px 0 110px; }

    .shop-top { display: flex; gap: 12px; align-items: stretch; flex-wrap: wrap; margin-bottom: 12px; }
    .promise {
      flex: 1 1 280px; display: flex; gap: 10px; align-items: center;
      background: var(--surface); border: 1px solid var(--line-soft); border-radius: 12px; padding: 10px 14px;
    }
    .promise-ic {
      width: 36px; height: 36px; border-radius: 10px; flex: none;
      display: grid; place-items: center; background: var(--leaf-soft); color: var(--gold-2);
    }
    .promise b { display: block; font-size: 0.95rem; }
    .promise span { font-size: 0.8rem; color: var(--muted); }

    .s-box {
      flex: 2 1 320px; display: flex; align-items: center; gap: 8px;
      background: var(--surface); border: 1.5px solid var(--line-soft); border-radius: 12px; padding: 0 12px;
      color: var(--muted);
    }
    .s-box:focus-within { border-color: var(--gold); }
    .s-box input {
      flex: 1; min-width: 0; border: none; background: transparent; color: var(--ink);
      font: inherit; font-size: 1rem; padding: 12px 0; outline: none;
    }
    .s-clear { border: none; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; padding: 4px; }

    .cats {
      position: sticky; top: 64px; z-index: 5;
      display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none;
      padding: 8px 0 10px; margin-bottom: 6px; background: var(--coal);
    }
    .cats::-webkit-scrollbar { display: none; }
    .cat {
      flex: none; border: 1.5px solid var(--line-soft); background: var(--surface); color: var(--ink);
      padding: 7px 16px; border-radius: 999px; font: inherit; font-size: 0.9rem; cursor: pointer; white-space: nowrap;
    }
    .cat.on { background: var(--gold-grad); color: #171307; border-color: transparent; font-weight: 600; }

    /* At least two per row on any phone; more as the screen grows. */
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    @media (min-width: 640px) { .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; } }
    @media (min-width: 900px) { .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    @media (min-width: 1180px) { .grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
    .sk { height: 270px; border-radius: 14px; }

    .pc {
      display: flex; flex-direction: column; min-width: 0;
      background: var(--surface); border: 1px solid var(--line-soft); border-radius: 14px; overflow: hidden;
      transition: border-color 0.15s ease, transform 0.15s ease;
    }
    .pc:hover { border-color: var(--line); transform: translateY(-2px); }
    .pc.off { opacity: 0.6; }
    .pc-img { position: relative; aspect-ratio: 1; background: #fff; }
    .pc-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .pc-tag {
      position: absolute; left: 8px; top: 8px; font-size: 0.7rem; font-weight: 600;
      background: rgba(0, 0, 0, 0.72); color: #fff; padding: 2px 8px; border-radius: 6px;
    }
    .pc-body { display: flex; flex-direction: column; gap: 4px; padding: 9px 10px 10px; flex: 1; }
    .pc-cat { font-size: 0.68rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--clay); }
    .pc-name {
      font-family: var(--font-body); font-size: 0.95rem; font-weight: 600; line-height: 1.25; margin: 0;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 2.5em;
    }
    .pc-unit { font-size: 0.8rem; color: var(--muted); }
    .packs { display: flex; flex-wrap: wrap; gap: 4px; }
    .pk {
      border: 1px solid var(--line-soft); background: transparent; color: var(--muted);
      font: inherit; font-size: 0.72rem; padding: 2px 7px; border-radius: 6px; cursor: pointer;
    }
    .pk.on { border-color: var(--gold); color: var(--gold-2); background: var(--leaf-soft); }

    .pc-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: auto; padding-top: 6px; }
    .price { font-weight: 700; font-size: 1rem; }
    .add {
      min-width: 66px; height: 32px; border-radius: 8px; cursor: pointer;
      border: 1.5px solid var(--gold); background: var(--leaf-soft); color: var(--gold-2);
      font: inherit; font-weight: 700; font-size: 0.85rem; letter-spacing: 0.04em;
    }
    .add:disabled { cursor: not-allowed; border-color: var(--line-soft); color: var(--muted); background: transparent; }
    .stepper {
      display: inline-flex; align-items: center; height: 32px; min-width: 76px;
      background: var(--gold-grad); border-radius: 8px; color: #171307; overflow: hidden;
    }
    .stepper button {
      width: 26px; height: 100%; border: none; background: transparent; color: inherit;
      font-size: 1.1rem; font-weight: 700; cursor: pointer;
    }
    .stepper span { flex: 1; text-align: center; font-weight: 700; font-size: 0.88rem; }

    .empty { padding: 30px 0; text-align: center; }
    .link-btn { border: none; background: none; color: var(--gold-2); cursor: pointer; font: inherit; text-decoration: underline; }
    .about-link { text-align: center; margin-top: 28px; font-size: 0.9rem; }
    .about-link a { color: var(--gold-2); }

    .cart-bar {
      position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 60;
      width: min(560px, calc(100% - 24px));
      display: flex; align-items: center; justify-content: space-between;
      background: var(--gold-grad); color: #171307; text-decoration: none;
      padding: 10px 16px; border-radius: 14px; box-shadow: var(--shadow);
    }
    .cb-left { display: flex; align-items: center; gap: 10px; }
    .cb-left b { display: block; font-size: 0.92rem; line-height: 1.1; }
    .cb-left small { font-size: 0.82rem; }
    .cb-right { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; }

    /* Phones: leave room on the right for the floating WhatsApp button. */
    @media (max-width: 700px) {
      .cart-bar { left: 12px; right: 78px; width: auto; transform: none; }
    }

    @media (max-width: 420px) {
      .pc-body { padding: 8px; }
      .pc-name { font-size: 0.88rem; }
      .add { min-width: 58px; }
    }
  `]
})
export class HomeComponent implements OnInit {
  private api = inject(ApiService);
  cart = inject(CartService);
  farm = FARM;
  img = new ProductImage();

  products: Product[] = [];
  categories: string[] = [];
  category = 'All';
  q = '';
  loading = true;
  error = '';

  /** Chosen pack label per product id; defaults to the first sellable pack. */
  pick: Record<string, string> = {};

  ngOnInit() {
    this.api.getProducts().subscribe({
      next: list => {
        // Upcoming items stay on the Products page where their status is explained.
        // In-stock first, sold-out after, each in the farm's own order.
        this.products = list
          .filter(p => !p.comingSoon)
          .sort((a, b) => Number(b.available) - Number(a.available) || (a.sortOrder ?? 100) - (b.sortOrder ?? 100));
        this.categories = [...new Set(this.products.map(p => p.category).filter((c): c is string => !!c))];
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.error = 'Products could not be loaded. Please check your connection and refresh.';
      }
    });
  }

  visible(): Product[] {
    const q = this.q.trim().toLowerCase();
    return this.products.filter(p =>
      (this.category === 'All' || p.category === this.category) &&
      (!q || `${p.name} ${p.category} ${p.description || ''}`.toLowerCase().includes(q)));
  }

  packsOf(p: Product): ProductVariant[] { return sellablePacks(p); }

  packOf(p: Product): ProductVariant | null {
    const packs = sellablePacks(p);
    if (packs.length === 0) return null;
    return packs.find(v => v.label === this.pick[p.id!]) || packs[0];
  }

  priceOf(p: Product): number { return this.packOf(p)?.price ?? p.price; }

  /** Quantity of this product, in the selected pack, already in the cart. */
  inCart(p: Product): number {
    const key = cartKey(p, this.packOf(p));
    return this.cart.items().find(i => i.key === key)?.qty || 0;
  }

  /** Packs go up one at a time; loose milk etc. by half a unit after the first. */
  private step(p: Product): number { return this.packOf(p) ? 1 : 0.5; }

  inc(p: Product) {
    const have = this.inCart(p);
    if (have === 0) this.cart.add(p, 1, this.packOf(p));
    else this.cart.setQty(cartKey(p, this.packOf(p)), have + this.step(p));
  }

  dec(p: Product) {
    const have = this.inCart(p);
    const next = have - this.step(p);
    // Below the first unit the item simply leaves the cart.
    this.cart.setQty(cartKey(p, this.packOf(p)), next < 1 && !this.packOf(p) ? 0 : next);
  }
}
