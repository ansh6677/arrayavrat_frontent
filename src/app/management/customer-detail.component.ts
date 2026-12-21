import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { ApiService } from '../core/api.service';
import { saveBlob } from '../core/download';
import { ConfirmService } from '../core/confirm.service';
import { ToastService } from '../core/toast.service';
import { AuthService } from '../core/auth.service';
import { sellablePacks } from '../core/cart.service';
import { isoDate, isoMonth, landmarksOf, monthLabel, monthStart, newRequestId } from '../core/farm';
import { Bill, DailyEntry, Offer, Payment, Product, ProductVariant, UserInfo } from '../core/models';
import { BillViewComponent } from '../shared/bill-view.component';
import { IconComponent } from '../shared/icon.component';

/**
 * A customer's complete page:
 * - "+ Daily Entry" popup (pick from the product list → rate auto-fills → live total)
 * - "+ Payment" popup
 * - Date-range bill + Download PDF + Print
 * - Edit customer (full admin)
 */
@Component({
  selector: 'app-customer-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, BillViewComponent, IconComponent],
  template: `
    <div class="no-print">
      <a routerLink="/management/panel/customers" class="muted">← All customers</a>

      @if (customer) {
        <div class="cd-head">
          <div>
            <h2>{{ customer.name }}</h2>
            <p class="mgmt-sub cd-meta">
              📞 {{ customer.phone }}
              @if (customer.landmark) { · 🏷 {{ customer.landmark }} }
              @if (customer.address) { · 📍 {{ customer.address }} }
            </p>
            @if (bill) {
              <span class="badge" [class.badge-due]="bill.outstanding > 0" [class.badge-clear]="bill.outstanding <= 0">
                Outstanding: ₹{{ bill.outstanding | number: '1.0-2' }}
              </span>
            }
            @if (!customer.active) { <span class="badge badge-off cd-off">Inactive</span> }
          </div>
          <div class="cd-actions">
            @if (auth.canEditCustomers()) {
              <button class="btn btn-primary" (click)="openEntry()">
                <app-icon name="plus" [size]="15" [stroke]="2.4" /> Daily Entry
              </button>
            }
            @if (auth.isFullAdmin()) {
              <button class="btn btn-gold" (click)="openPayment()">
                <app-icon name="wallet" [size]="15" /> Payment
              </button>
              <button class="btn btn-outline btn-oldpay" (click)="openOldDue()">
                <app-icon name="wallet" [size]="15" /> Old due
              </button>
            }
            @if (auth.canEditCustomers()) {
              <button class="btn btn-outline" (click)="openEdit()">
                <app-icon name="edit" [size]="15" /> Edit customer
              </button>
            }
          </div>
        </div>
      }

      @if (error) { <div class="alert alert-error">{{ error }}</div> }

      <div class="panel">
        <div class="toolbar">
          <div class="field">
            <label for="from">From date</label>
            <input id="from" type="date" name="from" [(ngModel)]="from" />
          </div>
          <div class="field">
            <label for="to">To date</label>
            <input id="to" type="date" name="to" [(ngModel)]="to" />
          </div>
          @if (!auth.isEntryStaff()) {
            <button class="btn btn-outline" (click)="exportBillCsv()" [disabled]="exportingCsv"
                    title="This bill as a CSV (opens in Excel)">
              @if (exportingCsv) { <span class="spinner"></span> } @else { <app-icon name="download" [size]="15" /> }
              CSV
            </button>
          }
          <button class="btn btn-outline" (click)="loadBill()" [disabled]="loading">
            @if (loading) { <span class="spinner"></span> } View bill
          </button>
        </div>
      </div>
    </div>

    @if (bill) {
      <app-bill-view
        [bill]="bill"
        [canManage]="auth.isFullAdmin()"
        [canEditEntries]="auth.canEditCustomers()"
        (removeEntry)="deleteEntry($event)"
        (removeSelected)="deleteSelectedEntries($event)"
        (removePayment)="deletePayment($event)"
        (paymentConfirmed)="loadBill()" />
    }

    <!-- ================= Daily Entry popup ================= -->
    @if (entryOpen) {
      <div class="modal-back" (click)="closeEntry()">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <h3>Daily entry — {{ customer?.name }}</h3>
            <button type="button" class="modal-close" (click)="closeEntry()" aria-label="Close">
              <app-icon name="close" [size]="16" [stroke]="2.2" />
            </button>
          </div>
          @if (modalError) { <div class="alert alert-error">{{ modalError }}</div> }
          <div class="form-grid">
            <div class="field">
              <label>From date <span class="req">*</span></label>
              <input type="date" name="efrom" [(ngModel)]="entryForm.from" (ngModelChange)="syncRange()" />
            </div>
            <div class="field">
              <label>To date <span class="req">*</span></label>
              <input type="date" name="eto" [(ngModel)]="entryForm.to" />
              <span class="hint">
                {{ dayCount() }} {{ dayCount() === 1 ? 'day' : 'days' }} — each selected product is
                added once per day at the quantity you set.
              </span>
            </div>

            <div class="field field-wide">
              <label>Products <span class="req">*</span></label>
              <div class="sheet">
                @for (p of products; track p.id) {
                  <div class="sheet-row" [class.on]="isPicked(p)">
                    <label class="pick">
                      <input type="checkbox" [checked]="isPicked(p)" (change)="togglePick(p)"
                             [attr.aria-label]="'Select ' + p.name" />
                      <span class="pick-body">
                        <span class="pick-name">{{ p.name }}</span>
                        <span class="pick-rate">
                          @if (packOf(p); as v) {
                            ₹{{ v.price | number: '1.0-2' }} / {{ v.label }}
                          } @else {
                            ₹{{ p.price | number: '1.0-2' }} / {{ p.unit }}
                          }
                        </span>
                      </span>
                    </label>

                    <div class="pick-qty">
                      @if (packsOf(p).length > 0) {
                        @for (v of packsOf(p); track v.label) {
                          <button type="button" class="qchip pchip" [class.on]="packOf(p)?.label === v.label"
                                  (click)="pickPack(p, v)">{{ v.label }}</button>
                        }
                        <input type="number" class="qbox" min="0" step="1"
                               [ngModel]="qtyOf(p)" [ngModelOptions]="{ standalone: true }"
                               (ngModelChange)="setQty(p, $event)"
                               [attr.aria-label]="'Packs of ' + p.name" />
                        <span class="qunit">packs</span>
                      } @else {
                        @for (q of quickQty; track q) {
                          <button type="button" class="qchip" [class.on]="isPicked(p) && qtyOf(p) === q"
                                  (click)="setQty(p, q)">{{ q }}</button>
                        }
                        <input type="number" class="qbox" min="0" step="0.5"
                               [ngModel]="qtyOf(p)" [ngModelOptions]="{ standalone: true }"
                               (ngModelChange)="setQty(p, $event)"
                               [attr.aria-label]="'Quantity for ' + p.name" />
                        <span class="qunit">{{ p.unit }}</span>
                      }
                    </div>

                    <div class="pick-line">
                      @if (isPicked(p)) { ₹{{ lineTotal(p) | number: '1.0-2' }} } @else { — }
                    </div>
                  </div>
                }
              </div>
            </div>

            <div class="field field-wide">
              <label>Coupon code (optional)</label>
              <div class="cp-row">
                <input name="ecoupon" class="cp-input" [(ngModel)]="entryForm.couponCode"
                       (ngModelChange)="onCouponTyped()" placeholder="e.g. ARYA10"
                       autocomplete="off" spellcheck="false" maxlength="20" />
                @if (entryForm.couponCode) {
                  <button type="button" class="btn btn-ghost btn-sm" (click)="clearCoupon()">Clear</button>
                }
              </div>
              @if (khataOffers.length > 0 && !entryForm.couponCode) {
                <div class="cp-chips">
                  <span class="cp-hint">Running today:</span>
                  @for (o of khataOffers; track o.code) {
                    <button type="button" class="cp-chip" (click)="pickCoupon(o.code)"
                            [title]="o.title">{{ o.code }} · {{ o.percentOff }}%</button>
                  }
                </div>
              }
              @if (couponError) { <span class="cp-bad">{{ couponError }}</span> }
              @else if (activeOffer()) {
                <span class="cp-good">
                  {{ activeOffer()?.percentOff }}% off — ₹{{ entryDiscount() | number: '1.0-2' }} comes off this entry.
                </span>
              }
            </div>

            <div class="field field-wide">
              <label>Note (optional)</label>
              <input name="enote" [(ngModel)]="entryForm.note" placeholder="e.g. evening delivery" />
            </div>
            <div class="field field-wide">
              <label>Payment status</label>
              <div class="seg">
                <button type="button" [class.on]="!entryForm.paid" (click)="entryForm.paid = false">
                  Unpaid <span class="seg-sub">added to balance</span>
                </button>
                <button type="button" class="paid" [class.on]="entryForm.paid" (click)="entryForm.paid = true">
                  Paid <span class="seg-sub">received now</span>
                </button>
              </div>
              @if (entryForm.paid) {
                <div class="mode-block">
                  <span class="mode-label">Received as</span>
                  <div class="seg mode-seg">
                    <button type="button" [class.on]="entryForm.paymentMode === 'Cash'"
                            (click)="entryForm.paymentMode = 'Cash'">
                      Cash <span class="seg-sub">offline</span>
                    </button>
                    <button type="button" [class.on]="entryForm.paymentMode === 'UPI'"
                            (click)="entryForm.paymentMode = 'UPI'">
                      UPI <span class="seg-sub">online</span>
                    </button>
                    <button type="button" [class.on]="entryForm.paymentMode === 'Bank'"
                            (click)="entryForm.paymentMode = 'Bank'">
                      Bank <span class="seg-sub">online</span>
                    </button>
                    <button type="button" [class.on]="entryForm.paymentMode === 'Other'"
                            (click)="entryForm.paymentMode = 'Other'">
                      Other <span class="seg-sub">online</span>
                    </button>
                  </div>
                  <span class="hint">
                    A payment of ₹{{ entryFinal() | number: '1.0-2' }}
                    is recorded automatically, and counts towards
                    {{ entryForm.paymentMode === 'Cash' ? 'cash' : 'online' }} collection on the dashboard.
                  </span>
                </div>
              } @else {
                <span class="hint">Amount will be added to the customer's outstanding balance.</span>
              }
            </div>
          </div>
          <div class="modal-actions">
            <div class="m-total m-aside">
              {{ pickedCount() }} product{{ pickedCount() === 1 ? '' : 's' }} × {{ dayCount() }}
              {{ dayCount() === 1 ? 'day' : 'days' }} ·
              @if (activeOffer()) {
                <s class="m-was">₹{{ entryTotal() | number: '1.0-2' }}</s>
                Total: ₹{{ entryPayable() | number: '1.0-2' }}
              } @else {
                Total: ₹{{ entryTotal() | number: '1.0-2' }}
              }
            </div>
            <button class="btn btn-ghost" (click)="closeEntry()">Cancel</button>
            <button class="btn btn-primary" (click)="saveEntry()" [disabled]="saving">
              @if (saving) { <span class="spinner"></span> } Save entry
            </button>
          </div>
        </div>
      </div>
    }

    <!-- ================= Payment popup ================= -->
    @if (paymentOpen) {
      <div class="modal-back" (click)="paymentOpen = false">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <h3>Record payment — {{ customer?.name }}</h3>
            <button type="button" class="modal-close" (click)="paymentOpen = false" aria-label="Close">
              <app-icon name="close" [size]="16" [stroke]="2.2" />
            </button>
          </div>
          @if (modalError) { <div class="alert alert-error">{{ modalError }}</div> }
          @if (bill) {
            <p class="m-note">Current outstanding: <b>₹{{ bill.outstanding | number: '1.0-2' }}</b></p>
          }
          <div class="form-grid">
            <div class="field">
              <label>Amount (₹) <span class="req">*</span></label>
              <input type="number" name="pamt" [(ngModel)]="paymentForm.amount" min="1" step="1" placeholder="e.g. 1500" />
            </div>
            <div class="field">
              <label>Payment date</label>
              <input type="date" name="pdate" [(ngModel)]="paymentForm.paymentDate" />
            </div>
            <div class="field">
              <label>Mode</label>
              <select name="pmode" [(ngModel)]="paymentForm.mode">
                <option value="Cash">Cash (offline)</option>
                <option value="UPI">UPI (online)</option>
                <option value="Bank">Bank transfer (online)</option>
                <option value="Other">Other (online)</option>
              </select>
            </div>
            <div class="field">
              <label>Note</label>
              <input name="pnote" [(ngModel)]="paymentForm.note" placeholder="Optional" />
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-ghost" (click)="paymentOpen = false">Cancel</button>
            <button class="btn btn-gold" (click)="savePayment()" [disabled]="saving">
              @if (saving) { <span class="spinner"></span> } Save payment
            </button>
          </div>
        </div>
      </div>
    }

    <!-- ================= Old due popup =================
         A past month's PENDING amount (purana baaki). It is saved as an
         unpaid entry, so the customer's outstanding goes UP — it is never
         marked paid by itself. Three fields only: amount, month, remarks. -->
    @if (oldDueOpen) {
      <div class="modal-back" (click)="oldDueOpen = false">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <h3>Old due — {{ customer?.name }}</h3>
            <button type="button" class="modal-close" (click)="oldDueOpen = false" aria-label="Close">
              <app-icon name="close" [size]="16" [stroke]="2.2" />
            </button>
          </div>
          @if (modalError) { <div class="alert alert-error">{{ modalError }}</div> }
          <p class="m-note">
            Purana baaki from a past month — it is <b>added to the outstanding</b> (not
            marked paid) and shows in amber on the bill and PDF. Clear it later by
            recording payments as usual.
          </p>
          <div class="form-grid">
            <div class="field">
              <label>Amount (₹) <span class="req">*</span></label>
              <input type="number" name="oamt" [(ngModel)]="oldDueForm.amount" min="1" step="1" placeholder="e.g. 1500" />
            </div>
            <div class="field">
              <label>For month (cycle) <span class="req">*</span></label>
              <input type="month" name="omonth" [(ngModel)]="oldDueForm.month" [max]="maxOldDueMonth" />
            </div>
            <div class="field field-wide">
              <label>Remarks</label>
              <input name="onote" [(ngModel)]="oldDueForm.note" placeholder="e.g. Jan ka paneer baaki" />
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-ghost" (click)="oldDueOpen = false">Cancel</button>
            <button class="btn btn-gold" (click)="saveOldDue()" [disabled]="saving">
              @if (saving) { <span class="spinner"></span> } Save old due
            </button>
          </div>
        </div>
      </div>
    }

    <!-- ================= Edit customer popup ================= -->
    @if (editOpen) {
      <div class="modal-back" (click)="editOpen = false">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head">
            <h3>Edit customer</h3>
            <button type="button" class="modal-close" (click)="editOpen = false" aria-label="Close">
              <app-icon name="close" [size]="16" [stroke]="2.2" />
            </button>
          </div>
          @if (modalError) { <div class="alert alert-error">{{ modalError }}</div> }
          <div class="form-grid">
            <div class="field">
              <label>Name <span class="req">*</span></label>
              <input name="cname" [(ngModel)]="editForm.name" />
            </div>
            <div class="field">
              <label>Phone (login id) <span class="req">*</span></label>
              <input name="cphone" [(ngModel)]="editForm.phone" />
            </div>
            <div class="field">
              <label>Email</label>
              <input name="cemail" [(ngModel)]="editForm.email" />
            </div>
            <div class="field">
              <label>Address</label>
              <input name="caddress" [(ngModel)]="editForm.address" />
            </div>
            <div class="field">
              <label>Landmark / Area</label>
              <input name="clandmark" [(ngModel)]="editForm.landmark" list="lm-edit"
                     placeholder="Pick from the list or type a new one" autocomplete="off" />
              <datalist id="lm-edit">
                @for (l of landmarks; track l) { <option [value]="l"></option> }
              </datalist>
            </div>
            <div class="field">
              <label>New password</label>
              <input name="cpass" [(ngModel)]="editForm.password" placeholder="Blank = no change" />
            </div>
            <div class="field">
              <label>Status</label>
              <div class="field field-wide">
                <label>Usual products <span class="hint-inline">pre-ticked in every daily entry</span></label>
                <div class="pref-grid">
                  @for (p of products; track p.id) {
                    <div class="pref">
                      <label class="pref-main">
                        <input type="checkbox" [checked]="editForm.preferredProductIds?.includes(p.id!)"
                               (change)="togglePreferred(p.id!)" />
                        <span>{{ p.name }}</span>
                      </label>
                      @if (editForm.preferredProductIds?.includes(p.id!)) {
                        <span class="pref-qty">
                          <input type="number" min="0.5" step="0.5"
                                 [ngModel]="editForm.preferredQuantities?.[p.id!]"
                                 [ngModelOptions]="{ standalone: true }"
                                 (ngModelChange)="setPreferredQty(p.id!, $event)"
                                 [attr.aria-label]="'Daily quantity of ' + p.name" />
                          <small>{{ p.unit }}</small>
                        </span>
                      }
                    </div>
                  }
                </div>
              </div>
              <select name="cactive" [(ngModel)]="editForm.active">
                <option [ngValue]="true">Active</option>
                <option [ngValue]="false">Inactive (login blocked)</option>
              </select>
            </div>
          </div>
          <div class="modal-actions">
            <button class="btn btn-ghost" (click)="editOpen = false">Cancel</button>
            <button class="btn btn-primary" (click)="saveEdit()" [disabled]="saving">
              @if (saving) { <span class="spinner"></span> } Update
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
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

    /* ---------- coupon on a khata entry ---------- */
    .pchip { letter-spacing: 0.02em; }
    .cp-row { display: flex; gap: 8px; align-items: center; }
    .cp-input { flex: 1; min-width: 0; text-transform: uppercase; letter-spacing: 0.1em; font-weight: 700; }
    .cp-input::placeholder { text-transform: none; letter-spacing: normal; font-weight: 400; }
    .cp-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 8px; }
    .cp-hint { font-size: 0.76rem; color: var(--muted); }
    .cp-chip {
      padding: 3px 11px; border-radius: 999px; cursor: pointer;
      background: #100E08; border: 1px dashed var(--line); color: var(--gold-2);
      font-family: var(--font-body); font-size: 0.76rem; font-weight: 700; letter-spacing: 0.04em;
    }
    .cp-chip:hover { background: var(--leaf-soft); }
    .cp-bad { font-size: 0.8rem; color: var(--danger); margin-top: 6px; }
    .cp-good { font-size: 0.8rem; color: var(--ok); margin-top: 6px; }
    .m-was { color: var(--muted); margin-right: 6px; }

    /* Entry sheet: every product on screen at once, with a checkbox and the
       quantities that actually get used day to day. */
    .sheet { border: 1px solid var(--line-soft); border-radius: 12px; overflow: hidden; }
    .sheet-row {
      display: grid; grid-template-columns: minmax(150px, 1.5fr) auto 78px;
      gap: 12px; align-items: center;
      padding: 10px 14px; border-bottom: 1px solid var(--line-soft);
      transition: background 0.15s ease;
    }
    .sheet-row:last-child { border-bottom: none; }
    .sheet-row.on { background: rgba(201, 162, 39, 0.08); }
    .pick { display: flex; align-items: center; gap: 10px; cursor: pointer; min-width: 0; }
    .pick input { width: 17px; height: 17px; accent-color: #C9A227; cursor: pointer; flex-shrink: 0; }
    .pick-body { min-width: 0; }
    .pick-name { display: block; font-weight: 600; color: var(--ivory); font-size: 0.92rem; }
    .pick-rate { display: block; font-size: 0.76rem; color: var(--muted); }
    .pick-qty { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .qchip {
      min-width: 34px; padding: 5px 8px; border-radius: 999px; cursor: pointer;
      border: 1px solid var(--line-soft); background: #100E08; color: var(--muted);
      font-size: 0.78rem; font-weight: 700;
    }
    .qchip:hover { border-color: var(--gold); color: var(--gold-2); }
    .qchip.on { background: var(--gold-grad); border-color: transparent; color: #171307; }
    .qbox { width: 62px; padding: 6px 8px; text-align: center; font-size: 0.84rem; }
    .qunit { font-size: 0.74rem; color: var(--muted); min-width: 34px; }
    .pick-line { text-align: right; font-weight: 700; color: var(--gold-2); font-size: 0.88rem; }
    @media (max-width: 620px) {
      .sheet-row { grid-template-columns: 1fr auto; }
      .pick-qty { grid-column: 1 / -1; }
      .pick-line { grid-column: 2; }
    }
    .cd-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin: 12px 0 18px; }
    .cd-actions { display: flex; gap: 10px; flex-wrap: wrap; }
    .btn-oldpay { border-color: #B87333; color: #E5A55D; }
    .btn-oldpay:hover { border-color: #E5A55D; background: rgba(217, 142, 50, 0.12); color: #F0BC7E; }
    .cd-meta { margin-bottom: 6px; }
    .cd-off { margin-left: 8px; }

    .seg { display: flex; gap: 8px; }
    .seg button {
      flex: 1; padding: 10px 12px; border-radius: 12px; cursor: pointer;
      background: #100E08; border: 1.5px solid var(--line-soft);
      color: var(--muted); font-weight: 700; font-size: 0.9rem;
      display: flex; flex-direction: column; align-items: center; gap: 2px;
      transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
    }
    .seg .seg-sub { font-size: 0.68rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; opacity: 0.7; }
    .seg button.on { border-color: var(--gold); color: var(--gold-2); background: rgba(228, 199, 102, 0.09); }
    .seg button.paid.on { border-color: #6FAE58; color: #9ACE84; background: rgba(122, 186, 96, 0.1); }
    .mode-block { margin-top: 12px; }
    .mode-label {
      display: block; margin-bottom: 7px;
      font-size: 0.74rem; font-weight: 700; letter-spacing: 0.1em;
      text-transform: uppercase; color: var(--muted);
    }
    .mode-seg button { padding: 8px 10px; font-size: 0.86rem; }
    .mode-block .hint { display: block; margin-top: 8px; }
    @media (max-width: 520px) { .mode-seg { flex-wrap: wrap; } .mode-seg button { flex: 1 1 44%; } }

    .paid-row { display: flex; align-items: center; gap: 10px; margin-top: 10px; flex-wrap: wrap; }
    .paid-row select { width: auto; height: 40px; padding: 8px 34px 8px 12px; }
    .paid-row > span:first-child { font-size: 0.85rem; color: var(--muted); font-weight: 600; }
  `]
})
export class CustomerDetailComponent implements OnInit {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(ToastService);
  private confirm = inject(ConfirmService);
  auth = inject(AuthService);

  customerId = '';
  customer: UserInfo | null = null;
  products: Product[] = [];
  bill: Bill | null = null;

  from = monthStart();
  to = isoDate();

  loading = false;
  saving = false;
  msg = '';
  error = '';
  modalError = '';

  entryOpen = false;
  paymentOpen = false;
  editOpen = false;
  unit = '';

  entryForm = { from: isoDate(), to: isoDate(), note: '', paid: false, paymentMode: 'Cash', couponCode: '' };

  /** Chosen pack label per product; unset means the smallest one. */
  packPick: Record<string, string> = {};

  /** Khata coupons running today — offered as chips so staff needn't remember codes. */
  khataOffers: Offer[] = [];
  couponError = '';

  /** productId -> quantity for the current basket (only picked products appear). */
  picked: Record<string, number> = {};
  /** Unique id for the current entry sheet — lets the backend ignore an accidental double submit. */
  private entryRequestId = '';
  quickQty = [0.5, 1, 1.5, 2];
  paymentForm = { amount: null as number | null, paymentDate: isoDate(), mode: 'Cash', note: '' };
  oldDueOpen = false;
  oldDueForm = { amount: null as number | null, month: '', note: '' };
  maxOldDueMonth = isoMonth();
  private oldDueRequestId = '';
  editForm: any = {};
  /** Landmarks already in use — suggestions for the edit form. */
  landmarks: string[] = [];

  /** Set when the page is opened from the grid's small + icon (?entry=1). */
  private autoEntry = false;
  /** Quick-entry mode: once the sheet closes (saved or cancelled), go back to the grid. */
  private returnToGrid = false;

  ngOnInit() {
    this.customerId = this.route.snapshot.paramMap.get('id') || '';
    this.autoEntry = this.route.snapshot.queryParamMap.get('entry') === '1';
    this.api.getAdminProducts().subscribe({ next: p => (this.products = p.filter(x => x.available)) });
    // Coupons usable on a khata entry today — shown as chips in the entry sheet.
    this.api.getLiveOffersFor('KHATA').subscribe({
      next: list => (this.khataOffers = list || []),
      error: () => (this.khataOffers = [])
    });
    this.loadCustomer();
    this.loadBill();
  }

  private loadCustomer() {
    this.api.getCustomers().subscribe({
      next: list => {
        this.customer = list.find(c => c.id === this.customerId) || null;
        this.landmarks = landmarksOf(list);
        if (this.autoEntry) {
          this.autoEntry = false;
          this.returnToGrid = true;
          this.openEntry();
        }
      }
    });
  }

  loadBill() {
    if (!this.customerId || !this.from || !this.to) return;
    this.loading = true;
    this.error = '';
    this.api.getCustomerBill(this.customerId, this.from, this.to).subscribe({
      next: bill => {
        this.bill = bill;
        this.loading = false;
      },
      error: err => {
        this.error = err?.error?.error || 'Could not load the bill.';
        this.loading = false;
      }
    });
  }

  // ---------------- Daily entry ----------------

  exportingCsv = false;

  /** The whole statement — purchases, payments, balances — as a spreadsheet. */
  exportBillCsv() {
    if (this.exportingCsv) return;
    this.exportingCsv = true;
    this.api.downloadCsv('customer-bill.csv', {
      customerId: this.customerId, from: this.from, to: this.to
    }).subscribe({
      next: blob => {
        saveBlob(blob, `bill_${this.customer?.name || 'customer'}_${this.from}_to_${this.to}.csv`);
        this.exportingCsv = false;
      },
      error: () => {
        this.exportingCsv = false;
        this.toast.error('Could not export the CSV.');
      }
    });
  }


  /** Closes the sheet; in quick-entry mode this also returns to the customer grid. */
  closeEntry() {
    this.entryOpen = false;
    if (this.returnToGrid) {
      this.returnToGrid = false;
      this.router.navigate(['/management/panel/customers']);
    }
  }

  openEntry() {
    this.entryForm = { from: isoDate(), to: isoDate(), note: '', paid: false, paymentMode: 'Cash', couponCode: '' };
    this.couponError = '';
    this.entryRequestId = newRequestId();
    // The customer's usual products (chosen when they were added) come
    // pre-ticked at quantity 1, so a routine day is two clicks: open, save.
    this.picked = {};
    this.packPick = {};
    for (const id of this.customer?.preferredProductIds || []) {
      this.picked[id] = this.customer?.preferredQuantities?.[id] || 1;
    }
    this.modalError = '';
    this.entryOpen = true;
  }

  /** Keeps the range valid when the start date is moved past the end date. */
  syncRange() {
    if (this.entryForm.to < this.entryForm.from) {
      this.entryForm.to = this.entryForm.from;
    }
  }

  isPicked(p: Product): boolean {
    return this.picked[p.id!] !== undefined;
  }

  qtyOf(p: Product): number {
    return this.picked[p.id!] ?? 1;
  }

  togglePick(p: Product) {
    if (this.isPicked(p)) {
      delete this.picked[p.id!];
    } else {
      this.picked[p.id!] = 1;
    }
  }

  /** Tapping a quantity chip also selects the product. */
  setQty(p: Product, qty: number) {
    const value = Math.round((Number(qty) || 0) * 100) / 100;
    if (value <= 0) {
      delete this.picked[p.id!];
      return;
    }
    this.picked[p.id!] = value;
  }

  pickedCount(): number {
    return Object.keys(this.picked).length;
  }

  packsOf(p: Product): ProductVariant[] { return sellablePacks(p); }

  packOf(p: Product): ProductVariant | null {
    const packs = this.packsOf(p);
    if (packs.length === 0) return null;
    return packs.find(v => v.label === this.packPick[p.id!]) || packs[0];
  }

  /** Choosing a pack also ticks the product, the same way a quantity chip does. */
  pickPack(p: Product, v: ProductVariant) {
    this.packPick[p.id!] = v.label;
    if (!this.isPicked(p)) this.picked[p.id!] = 1;
  }

  /** One product's cost for a single day — the pack price wins when there is one. */
  lineTotal(p: Product): number {
    const pack = this.packOf(p);
    const unit = pack ? pack.price : p.price;
    return Math.round(this.qtyOf(p) * unit * 100) / 100;
  }

  /** Inclusive number of days in the selected range. */
  dayCount(): number {
    const from = new Date(this.entryForm.from);
    const to = new Date(this.entryForm.to);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || to < from) return 0;
    return Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  }

  /** Grand total before any coupon: every picked product, once per day in the range. */
  entryTotal(): number {
    const perDay = this.products
      .filter(p => this.isPicked(p))
      .reduce((sum, p) => sum + this.lineTotal(p), 0);
    return Math.round(perDay * this.dayCount() * 100) / 100;
  }

  /* ---------------- coupon on the entry sheet ---------------- */

  /**
   * The offer the typed code matches, if any. Matching happens against the
   * live list the panel loaded, so an expired or website-only code simply
   * never matches here — and the backend checks it again on save.
   */
  activeOffer(): Offer | null {
    const typed = (this.entryForm.couponCode || '').trim().toUpperCase();
    if (!typed) return null;
    return this.khataOffers.find(o => o.code === typed) || null;
  }

  entryDiscount(): number {
    const offer = this.activeOffer();
    if (!offer) return 0;
    return Math.round(this.entryTotal() * offer.percentOff) / 100;
  }

  entryPayable(): number {
    return Math.round((this.entryTotal() - this.entryDiscount()) * 100) / 100;
  }

  /** What the customer actually owes — the coupon, if any, already taken off. */
  entryFinal(): number {
    return this.activeOffer() ? this.entryPayable() : this.entryTotal();
  }

  onCouponTyped() {
    const typed = (this.entryForm.couponCode || '').trim().toUpperCase();
    this.entryForm.couponCode = typed;
    // Silent until they have typed enough for a verdict to be useful.
    this.couponError = (typed.length >= 3 && !this.activeOffer())
      ? 'No khata coupon is running with this code today.'
      : '';
  }

  pickCoupon(code: string) {
    this.entryForm.couponCode = code;
    this.couponError = '';
  }

  clearCoupon() {
    this.entryForm.couponCode = '';
    this.couponError = '';
  }

  saveEntry() {
    // Re-entry guard: a double tap can land before the disabled state paints,
    // so the method itself refuses to run twice while a save is in flight.
    if (this.saving) return;
    this.modalError = '';
    const items = this.products
      .filter(p => this.isPicked(p))
      .map(p => ({ productId: p.id!, quantity: this.qtyOf(p), packLabel: this.packOf(p)?.label }));

    if (items.length === 0) { this.modalError = 'Select at least one product.'; return; }
    if (!this.entryForm.from || !this.entryForm.to) { this.modalError = 'Choose both a From and a To date.'; return; }
    if (this.dayCount() <= 0) { this.modalError = 'The To date cannot be before the From date.'; return; }
    if (this.dayCount() > 92) { this.modalError = 'Please choose a range of 92 days or less.'; return; }
    if (this.entryForm.couponCode && !this.activeOffer()) {
      this.modalError = 'That coupon code is not running on the khata today. Clear it, or pick one of the codes shown.';
      return;
    }

    this.saving = true;
    this.api.addEntriesBulk({
      customerId: this.customerId,
      from: this.entryForm.from,
      to: this.entryForm.to,
      note: this.entryForm.note || undefined,
      paid: this.entryForm.paid,
      paymentMode: this.entryForm.paid ? this.entryForm.paymentMode : undefined,
      items,
      couponCode: this.entryForm.couponCode || undefined,
      requestId: this.entryRequestId
    }).subscribe({
      next: res => {
        this.saving = false;
        this.entryOpen = false;
        if (!res.duplicate) {
          const saved = res.discount && res.discount > 0 ? ` (${res.couponCode} saved ₹${res.discount})` : '';
          const label = `${res.created} ${res.created === 1 ? 'entry' : 'entries'} across ${res.days} ${res.days === 1 ? 'day' : 'days'} — ₹${res.totalAmount}${saved}`;
          if (this.entryForm.paid) {
            this.toast.success(`Saved & marked paid: ${label}.`);
          } else {
            this.toast.info(`Saved on credit: ${label} added to outstanding.`);
          }
        }
        if (this.returnToGrid) {
          // Quick entry from the grid's + icon: job done, straight back to the list.
          this.returnToGrid = false;
          this.router.navigate(['/management/panel/customers']);
          return;
        }
        this.loadBill();
      },
      error: err => {
        this.saving = false;
        this.modalError = err?.error?.error || 'Could not save the entries.';
      }
    });
  }

  /**
   * Deletes a ticked selection in one request.
   *
   * The confirm names the count and the amount because this is the one action
   * on the page that can wipe a month of khata in a single tap, and an entry
   * cannot be undeleted.
   */
  async deleteSelectedEntries(entries: DailyEntry[]) {
    if (entries.length === 0) return;
    const total = Math.round(entries.reduce((s, e) => s + e.total, 0) * 100) / 100;
    const ok = await this.confirm.ask({
      title: `Delete ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}?`,
      message: `This removes ₹${total.toFixed(2)} from ${this.customer?.name || 'this customer'}'s khata. `
        + 'Any payment recorded automatically with a paid entry is removed too. This cannot be undone.',
      confirmLabel: `Delete ${entries.length}`
    });
    if (!ok) return;

    this.api.deleteEntriesBulk(entries.map(e => e.id!)).subscribe({
      next: res => {
        this.toast.success(`${res.deleted} ${res.deleted === 1 ? 'entry' : 'entries'} deleted — ₹${res.amount} removed.`);
        this.loadBill();
      },
      error: err => this.toast.error(err?.error?.error || 'Could not delete the selected entries.')
    });
  }

  async deleteEntry(e: DailyEntry) {
    const ok = await this.confirm.ask({
      title: 'Delete this entry?',
      message: `${e.productName} — ₹${e.total}. The customer's balance will be recalculated without it.`,
      confirmLabel: 'Delete entry'
    });
    if (!ok) return;
    this.api.deleteEntry(e.id!).subscribe({
      next: () => {
        this.toast.success('Entry deleted — totals updated.');
        this.loadBill();
      },
      error: err => this.toast.error(err?.error?.error || 'Delete failed.')
    });
  }

  // ---------------- Payment ----------------

  openPayment() {
    this.paymentForm = { amount: null, paymentDate: isoDate(), mode: 'Cash', note: '' };
    this.modalError = '';
    this.paymentOpen = true;
  }

  savePayment() {
    if (this.saving) return;
    this.modalError = '';
    if (!this.paymentForm.amount || this.paymentForm.amount <= 0) { this.modalError = 'Please enter a valid amount.'; return; }

    this.saving = true;
    this.api.addPayment({
      customerId: this.customerId,
      amount: this.paymentForm.amount,
      paymentDate: this.paymentForm.paymentDate,
      mode: this.paymentForm.mode,
      note: this.paymentForm.note || undefined
    }).subscribe({
      next: p => {
        this.saving = false;
        this.paymentOpen = false;
        this.toast.success(`Payment saved: ₹${p.amount}. Outstanding updated.`);
        this.loadBill();
      },
      error: err => {
        this.saving = false;
        this.modalError = err?.error?.error || 'Could not save the payment.';
      }
    });
  }

  // ---------------- Old due (past month's pending khata) ----------------

  openOldDue() {
    this.oldDueForm = { amount: null, month: '', note: '' };
    this.maxOldDueMonth = isoMonth();
    this.oldDueRequestId = newRequestId();
    this.modalError = '';
    this.oldDueOpen = true;
  }

  saveOldDue() {
    if (this.saving) return;
    this.modalError = '';
    if (!this.oldDueForm.amount || this.oldDueForm.amount <= 0) { this.modalError = 'Please enter a valid amount.'; return; }
    if (!this.oldDueForm.month) { this.modalError = 'Please choose the month this due belongs to.'; return; }
    if (this.oldDueForm.month > this.maxOldDueMonth) { this.modalError = 'The month cannot be in the future.'; return; }

    this.saving = true;
    this.api.addOldDue({
      customerId: this.customerId,
      amount: this.oldDueForm.amount,
      month: this.oldDueForm.month,
      note: this.oldDueForm.note || undefined,
      requestId: this.oldDueRequestId
    }).subscribe({
      next: e => {
        this.saving = false;
        this.oldDueOpen = false;
        this.toast.info(`Old due added: ₹${e.total} for ${monthLabel(e.forPeriod)} — outstanding went up.`);
        this.loadBill();
      },
      error: err => {
        this.saving = false;
        this.modalError = err?.error?.error || 'Could not save the old due.';
      }
    });
  }

  async deletePayment(p: Payment) {
    // A PENDING row is a customer's unverified claim — it was never counted in
    // the khata, so deleting it rejects the claim and changes no totals.
    const pending = p.status === 'PENDING';
    const ok = await this.confirm.ask({
      title: pending ? 'Reject this reported payment?' : 'Delete this payment?',
      message: pending
        ? `The customer reported ₹${p.amount} by UPI. Rejecting it removes the claim; the outstanding does not change (it was never deducted).`
        : `₹${p.amount} will be removed, and the outstanding balance will go back up by that much.`,
      confirmLabel: pending ? 'Reject claim' : 'Delete payment'
    });
    if (!ok) return;
    this.api.deletePayment(p.id!).subscribe({
      next: () => {
        this.toast.success(pending ? 'Claim rejected.' : 'Payment deleted — totals updated.');
        this.loadBill();
      },
      error: err => this.toast.error(err?.error?.error || 'Delete failed.')
    });
  }

  // ---------------- Edit customer ----------------

  openEdit() {
    if (!this.customer) return;
    this.editForm = {
      name: this.customer.name,
      phone: this.customer.phone,
      email: this.customer.email || '',
      address: this.customer.address || '',
      landmark: this.customer.landmark || '',
      password: '',
      active: this.customer.active,
      preferredProductIds: [...(this.customer.preferredProductIds || [])],
      preferredQuantities: { ...(this.customer.preferredQuantities || {}) }
    };
    // Every ticked product carries a quantity, even for records saved before
    // quantities existed.
    for (const id of this.editForm.preferredProductIds || []) {
      if (!this.editForm.preferredQuantities![id]) this.editForm.preferredQuantities![id] = 1;
    }
    this.modalError = '';
    this.editOpen = true;
  }

  togglePreferred(id: string) {
    const list: string[] = this.editForm.preferredProductIds || (this.editForm.preferredProductIds = []);
    const qtys = this.editForm.preferredQuantities || (this.editForm.preferredQuantities = {});
    const i = list.indexOf(id);
    if (i >= 0) {
      list.splice(i, 1);
      delete qtys[id];
    } else {
      list.push(id);
      qtys[id] = qtys[id] || 1;
    }
  }

  /** Usual daily quantity for a ticked product; blank or 0 falls back to 1. */
  setPreferredQty(id: string, value: number) {
    const qtys = this.editForm.preferredQuantities || (this.editForm.preferredQuantities = {});
    const qty = Math.round((Number(value) || 0) * 100) / 100;
    qtys[id] = qty > 0 ? qty : 1;
  }

  saveEdit() {
    if (this.saving) return;
    this.modalError = '';
    if (!this.editForm.name?.trim() || !this.editForm.phone?.trim()) {
      this.modalError = 'Name and phone are required.';
      return;
    }
    this.saving = true;
    this.api.updateCustomer(this.customerId, this.editForm).subscribe({
      next: updated => {
        this.saving = false;
        this.editOpen = false;
        this.customer = updated;
        this.msg = 'Customer updated.';
        this.loadBill();
      },
      error: err => {
        this.saving = false;
        this.modalError = err?.error?.error || 'Could not update. Please try again.';
      }
    });
  }
}
