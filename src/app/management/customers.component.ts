import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';

import { ApiService } from '../core/api.service';
import { saveBlob } from '../core/download';
import { landmarksOf } from '../core/farm';
import { ToastService } from '../core/toast.service';
import { AuthService } from '../core/auth.service';
import { Product, UserInfo } from '../core/models';
import { IconComponent } from '../shared/icon.component';

@Component({
  selector: 'app-customers',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent],
  template: `
    <h2>Customers</h2>
    <p class="mgmt-sub">Click any customer to open their page — daily entries, payments and bills all live there.</p>

    <div class="panel">
      <div class="toolbar">
        <div class="field field-grow">
          <label for="q">Search</label>
          <input id="q" name="q" [(ngModel)]="q" placeholder="Search by name, phone or landmark…" />
        </div>
        @if (landmarks().length > 0) {
          <div class="field">
            <label for="lm">Landmark</label>
            <select id="lm" name="lm" [(ngModel)]="landmark">
              <option value="">All landmarks</option>
              @for (l of landmarks(); track l) { <option [value]="l">{{ l }} ({{ countAt(l) }})</option> }
              <option value="__none">No landmark</option>
            </select>
          </div>
        }
        @if (auth.isFullAdmin()) {
          <button class="btn btn-outline" (click)="exportCsv()" [disabled]="exporting"
                title="Download the customer register as CSV">
          @if (exporting) { <span class="spinner"></span> } @else { <app-icon name="download" [size]="15" /> }
          Export CSV
        </button>
        }
        @if (auth.canEditCustomers()) {
          <button class="btn btn-primary" (click)="openAdd()">
            <app-icon name="plus" [size]="15" [stroke]="2.4" /> Add customer
          </button>
        }
      </div>

      <!-- Two clear groups: customers the farm added vs self-registered ones. -->
      <div class="src-tabs">
        <button class="chip" [class.on]="src === 'ALL'" (click)="src = 'ALL'">All ({{ inScope().length }})</button>
        <button class="chip" [class.on]="src === 'ADF'" (click)="src = 'ADF'">Cust by ADF ({{ countBy('ADF') }})</button>
        <button class="chip" [class.on]="src === 'PAGE'" (click)="src = 'PAGE'">Cust by Page ({{ countBy('PAGE') }})</button>
      </div>

      <!--
        Inactive customers are hidden by default. They are people who have
        stopped taking delivery, so leaving them in the working list makes the
        daily round longer than it is — but they are never deleted, because
        their khata and history have to stay reachable.
      -->
      <div class="src-tabs status-tabs">
        <button class="chip" [class.on]="status === 'ACTIVE'" (click)="status = 'ACTIVE'">
          Active ({{ countActive(true) }})
        </button>
        <button class="chip" [class.on]="status === 'INACTIVE'" (click)="status = 'INACTIVE'">
          Inactive ({{ countActive(false) }})
        </button>
        <button class="chip" [class.on]="status === 'ALL'" (click)="status = 'ALL'">
          Everyone ({{ customers.length }})
        </button>
      </div>

      @if (loading) {
        <div class="skeleton" style="height: 240px;"></div>
      } @else if (filtered().length === 0) {
        <p class="muted">
          No {{ status === 'INACTIVE' ? 'inactive' : status === 'ACTIVE' ? 'active' : '' }} customers
          found@if (q) { for “{{ q }}” }.
          @if (status === 'ACTIVE' && countActive(false) > 0) {
            <button type="button" class="link-btn" (click)="status = 'ALL'">
              Show the {{ countActive(false) }} inactive {{ countActive(false) === 1 ? 'one' : 'ones' }} too
            </button>
          }
        </p>
      } @else {
        <p class="muted list-count">
          {{ filtered().length }} of {{ customers.length }} customers
          @if (status === 'ACTIVE' && countActive(false) > 0) {
            · {{ countActive(false) }} inactive hidden
          }
        </p>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr><th class="qe-head" aria-label="Quick daily entry"></th><th>Customer</th><th>Phone</th><th>Landmark</th><th>Address</th><th>Status</th><th class="right">Open</th></tr>
            </thead>
            <tbody>
              @for (c of filtered(); track c.id) {
                <tr class="row-click" (click)="open(c)">
                  <!-- First AND pinned-left: instantly visible on a phone, and it
                       stays put even when the table is scrolled sideways. -->
                  <td class="qe-cell">
                    <button type="button" class="qe-btn" (click)="quickEntry(c, $event)"
                            title="Add a daily entry" aria-label="Add a daily entry">
                      <app-icon name="plus" [size]="15" [stroke]="2.6" />
                    </button>
                  </td>
                  <td>
                    <span class="cust">
                      <span class="cust-av">{{ initials(c.name) }}</span>
                      <b>{{ c.name }}</b>
                      @if (sourceOf(c) === 'PAGE') { <span class="src-tag src-page">Page</span> }
                      @else { <span class="src-tag src-adf">ADF</span> }
                    </span>
                  </td>
                  <td>{{ c.phone }}</td>
                  <td>{{ c.landmark || '—' }}</td>
                  <td>{{ c.address || '—' }}</td>
                  <td>
                    @if (c.active) { <span class="badge badge-ok">Active</span> }
                    @else { <span class="badge badge-off">Inactive</span> }
                  </td>
                  <td class="right row-actions">
                    <span class="btn btn-outline btn-sm">Open <app-icon name="arrow-right" [size]="14" /></span>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>

    <!-- ============ Add customer modal ============ -->
    @if (addOpen) {
      <div class="modal-back" (click)="addOpen = false">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <h3>New customer</h3>
            <button type="button" class="modal-close" (click)="addOpen = false" aria-label="Close">
              <app-icon name="close" [size]="16" [stroke]="2.2" />
            </button>
          </div>
          @if (error) { <div class="alert alert-error">{{ error }}</div> }
          <div class="form-grid">
            <div class="field">
              <label>Name <span class="req">*</span></label>
              <input name="fname" [(ngModel)]="form.name" placeholder="Full name" />
            </div>
            <div class="field">
              <label>Phone <span class="req">*</span></label>
              <input name="fphone" [(ngModel)]="form.phone" placeholder="10-digit mobile (login id)" />
            </div>
            <div class="field">
              <label>Email</label>
              <input name="femail" [(ngModel)]="form.email" placeholder="Optional" />
            </div>
            <div class="field">
              <label>Address</label>
              <input name="faddress" [(ngModel)]="form.address" placeholder="Delivery address" />
            </div>
            <div class="field">
              <label>Landmark / Area</label>
              <input name="flandmark" [(ngModel)]="form.landmark" list="lm-add"
                     placeholder="Pick from the list or type a new one" autocomplete="off" />
              <datalist id="lm-add">
                @for (l of landmarks(); track l) { <option [value]="l"></option> }
              </datalist>
            </div>
            <div class="field">
              <label>Password</label>
              <input name="fpass" [(ngModel)]="form.password" placeholder="Leave blank to use phone number as password" />
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-ghost" (click)="addOpen = false">Cancel</button>
            <div class="field field-wide">
              <label>Usual products <span class="hint-inline">pre-ticked in every daily entry</span></label>
              @if (products.length === 0) {
                <p class="muted" style="font-size: 0.82rem;">Loading products…</p>
              } @else {
                <div class="pref-grid">
                  @for (p of products; track p.id) {
                    <div class="pref">
                      <label class="pref-main">
                        <input type="checkbox" [checked]="form.preferredProductIds.includes(p.id!)"
                               (change)="togglePreferred(p.id!)" />
                        <span>{{ p.name }}</span>
                      </label>
                      @if (form.preferredProductIds.includes(p.id!)) {
                        <span class="pref-qty">
                          <input type="number" min="0.5" step="0.5"
                                 [ngModel]="form.preferredQuantities[p.id!]"
                                 [ngModelOptions]="{ standalone: true }"
                                 (ngModelChange)="setPreferredQty(p.id!, $event)"
                                 [attr.aria-label]="'Daily quantity of ' + p.name" />
                          <small>{{ p.unit }}</small>
                        </span>
                      }
                    </div>
                  }
                </div>
                <p class="hint" style="margin-top: 8px;">
                  The quantity you set here comes pre-filled in every daily entry — one tap to save a routine day.
                </p>
              }
            </div>
            <button class="btn btn-primary" (click)="save()" [disabled]="saving">
              @if (saving) { <span class="spinner"></span> } Save customer
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .status-tabs { margin-top: 8px; }
    .link-btn {
      background: none; border: none; cursor: pointer; padding: 0 0 0 4px;
      font-family: var(--font-body); font-size: inherit; color: var(--gold-2);
      text-decoration: underline dotted; text-underline-offset: 3px;
    }
    .link-btn:hover { color: #F2DE9B; }
    .src-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
    .src-tag {
      font-size: 0.6rem; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
      border-radius: 999px; padding: 2px 8px; margin-left: 8px; vertical-align: middle;
    }
    .src-adf { color: var(--gold-2); border: 1px solid rgba(228, 199, 102, 0.4); }
    .src-page { color: #8FC7E8; border: 1px solid rgba(143, 199, 232, 0.4); }
    .row-actions { white-space: nowrap; }
    .qe-head, .qe-cell {
      position: sticky; left: 0; width: 54px; min-width: 54px; text-align: center;
    }
    thead .qe-head { z-index: 3; background: #100E08; }
    .qe-cell {
      z-index: 2; background: var(--surface);
      box-shadow: 12px 0 14px -12px rgba(0, 0, 0, 0.65);
    }
    .qe-btn {
      width: 38px; height: 38px; border-radius: 50%; cursor: pointer;
      border: 1.5px solid var(--gold); background: transparent; color: var(--gold-2);
      display: inline-grid; place-items: center; vertical-align: middle;
      transition: background 0.15s ease, transform 0.15s ease;
    }
    .qe-btn:hover { background: var(--gold-grad); color: #171307; transform: scale(1.08); }
    .pref-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; }
    .pref {
      display: flex; align-items: center; justify-content: space-between; gap: 9px;
      border: 1px solid var(--line-soft); border-radius: 10px; padding: 8px 10px 8px 12px;
      font-size: 0.88rem; color: var(--ivory);
    }
    .pref-main { display: flex; align-items: center; gap: 9px; cursor: pointer; min-width: 0; flex: 1; }
    .pref-qty { display: inline-flex; align-items: center; gap: 5px; }
    .pref-qty input { width: 58px; padding: 5px 7px; text-align: center; font-size: 0.84rem; }
    .pref-qty small { color: var(--muted); font-size: 0.72rem; min-width: 28px; }
    .pref:has(input:checked) { border-color: var(--gold); background: rgba(201, 162, 39, 0.08); }
    .pref-main input { width: 16px; height: 16px; accent-color: #C9A227; flex-shrink: 0; }
    .hint-inline { font-weight: 400; font-size: 0.74rem; color: var(--muted); margin-left: 6px; }

    .list-count { font-size: 0.84rem; margin-bottom: 10px; }
    .cust { display: inline-flex; align-items: center; gap: 11px; }
    .cust-av {
      width: 34px; height: 34px; border-radius: 50%; flex-shrink: 0;
      display: grid; place-items: center;
      font-family: var(--font-display); font-size: 0.85rem; color: #171307;
      background: var(--gold-grad);
    }
  `]
})
export class CustomersComponent implements OnInit {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private router = inject(Router);
  auth = inject(AuthService);

  customers: UserInfo[] = [];
  products: Product[] = [];
  q = '';
  /** Source filter: ALL | ADF (farm-added) | PAGE (self-registered). */
  src: 'ALL' | 'ADF' | 'PAGE' = 'ALL';
  /** Inactive customers are off the working list until asked for. */
  status: 'ACTIVE' | 'INACTIVE' | 'ALL' = 'ACTIVE';
  loading = true;
  addOpen = false;
  saving = false;
  msg = '';
  error = '';

  form = {
    name: '', phone: '', email: '', address: '', landmark: '', password: '',
    preferredProductIds: [] as string[],
    preferredQuantities: {} as Record<string, number>
  };

  ngOnInit() {
    this.load();
    this.api.getAdminProducts().subscribe({ next: p => (this.products = p.filter(x => x.available)) });
  }

  /** Old records have no source saved — they were added by the farm. */
  sourceOf(c: UserInfo): 'ADF' | 'PAGE' {
    return c.signupSource === 'PAGE' ? 'PAGE' : 'ADF';
  }

  /**
   * Everyone the active/inactive choice lets through. The source tabs count
   * within this, so "Cust by ADF (12)" never promises rows the list won't show.
   */
  inScope(): UserInfo[] {
    if (this.status === 'ALL') return this.customers;
    const wantActive = this.status === 'ACTIVE';
    return this.customers.filter(c => c.active === wantActive);
  }

  countBy(src: 'ADF' | 'PAGE'): number {
    return this.inScope().filter(c => this.sourceOf(c) === src).length;
  }

  countActive(active: boolean): number {
    return this.customers.filter(c => c.active === active).length;
  }

  togglePreferred(id: string) {
    const i = this.form.preferredProductIds.indexOf(id);
    if (i >= 0) {
      this.form.preferredProductIds.splice(i, 1);
      delete this.form.preferredQuantities[id];
    } else {
      this.form.preferredProductIds.push(id);
      this.form.preferredQuantities[id] = this.form.preferredQuantities[id] || 1;
    }
  }

  /** Usual daily quantity for a ticked product; blank or 0 falls back to 1. */
  setPreferredQty(id: string, value: number) {
    const qty = Math.round((Number(value) || 0) * 100) / 100;
    this.form.preferredQuantities[id] = qty > 0 ? qty : 1;
  }

  exporting = false;

  exportCsv() {
    if (this.exporting) return;
    this.exporting = true;
    this.api.downloadCsv('customers.csv').subscribe({
      next: blob => { saveBlob(blob, 'customers.csv'); this.exporting = false; },
      error: () => (this.exporting = false)
    });
  }

  /** The grid's small + icon: opens the customer with the entry sheet ready. */
  quickEntry(c: UserInfo, ev: Event) {
    ev.stopPropagation();
    this.router.navigate(['/management/panel/customers', c.id], { queryParams: { entry: 1 } });
  }

  load() {
    this.loading = true;
    this.api.getCustomers().subscribe({
      next: list => {
        this.customers = list;
        this.loading = false;
      },
      error: () => (this.loading = false)
    });
  }

  filtered(): UserInfo[] {
    const q = this.q.trim().toLowerCase();
    const scoped = this.inScope();
    let list = this.src === 'ALL' ? scoped : scoped.filter(c => this.sourceOf(c) === this.src);
    if (this.landmark === '__none') list = list.filter(c => !(c.landmark || '').trim());
    else if (this.landmark) {
      const want = this.landmark.toLowerCase();
      list = list.filter(c => (c.landmark || '').trim().toLowerCase() === want);
    }
    if (!q) return list;
    return list.filter(c => (c.name + ' ' + c.phone + ' ' + (c.landmark || '')).toLowerCase().includes(q));
  }

  /** Landmark filter: '' = all, '__none' = customers without one. */
  landmark = '';

  /** Every landmark already used, for the filter and the add-form suggestions. */
  landmarks(): string[] {
    return landmarksOf(this.customers);
  }

  countAt(l: string): number {
    const want = l.toLowerCase();
    return this.inScope().filter(c => (c.landmark || '').trim().toLowerCase() === want).length;
  }

  /** Up to two initials for the row avatar. */
  initials(name: string): string {
    return (name || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(w => w[0].toUpperCase())
      .join('');
  }

  open(c: UserInfo) {
    this.router.navigate(['/management/panel/customers', c.id]);
  }

  openAdd() {
    // Pre-filled with the landmark being viewed, so adding a row of neighbours is quick.
    const lm = this.landmark && this.landmark !== '__none' ? this.landmark : '';
    this.form = { name: '', phone: '', email: '', address: '', landmark: lm, password: '', preferredProductIds: [], preferredQuantities: {} };
    this.error = '';
    this.addOpen = true;
  }

  save() {
    this.error = '';
    this.msg = '';
    if (!this.form.name.trim() || !this.form.phone.trim()) {
      this.error = 'Name and phone are required.';
      return;
    }
    this.saving = true;
    this.api.addCustomer(this.form).subscribe({
      next: created => {
        this.saving = false;
        this.addOpen = false;
        this.toast.success('Customer added. (If the password was left blank, the phone number is the password.)');
        this.load();
        this.router.navigate(['/management/panel/customers', created.id]);
      },
      error: err => {
        this.saving = false;
        this.error = err?.error?.error || 'Could not save. Please try again.';
      }
    });
  }
}
