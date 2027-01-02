import { Component, computed, input } from '@angular/core';
import { Body } from './models';
import { money } from './finance';
import { expenseGroups } from './trip-expenses';

@Component({
  selector: 'mm-expense-shares',
  template: `
    <details class="breakdown" #panel (toggle)="expanded = panel.open">
      <summary>Who owes what for this expense?</summary>
      @if (expanded) {
        @let b = expense();
        @let payer = b['payerId'];
        @let fund = payer === tripId();
        <p class="intro">
          @if (fund) {
            {{ name(b['holderId'] || ownerId()) }} paid {{ format(b['amount']) }} from the trip
            fund. Each share counts against the fund balance.
          } @else {
            {{ name(payer) }} paid {{ format(b['amount']) }} upfront.
          }
        </p>
        @for (g of groups(); track g.participantId) {
          @let coordinator = name(g.participantId);
          <section class="allocation">
            <div class="total">
              <strong
                >{{ coordinator }}{{ g.size && g.size > 1 ? ' +' + (g.size - 1) : '' }}</strong
              >
              <strong>{{ format(g.amount) }}</strong>
            </div>
            <div class="explanation">
              @if (g.size && g.size > 1) {
                {{ g.size }} people · Group total
                @if (g.uniform) {
                  · {{ format(g.people[0]) }} each
                }
              }
            </div>
            @if (g.people.length > 1) {
              <details class="members">
                <summary>Individual shares ({{ g.size }})</summary>
                @for (share of g.people; track $index) {
                  <div class="person">
                    <span>{{ $index === 0 ? coordinator : 'Guest ' + $index }}</span>
                    <span>{{ format(share) }}</span>
                  </div>
                }
                @if (!g.uniform) {
                  <small>Rounding is included in the individual amounts.</small>
                }
              </details>
            } @else if (!g.people.length) {
              <small>{{
                g.size
                  ? 'Custom allocation · total only'
                  : 'Custom allocation · original headcount unavailable'
              }}</small>
            }
            <div class="responsibility">
              @if (fund) {
                Covered by trip fund
              } @else if (g.participantId === payer) {
                {{
                  g.size && g.size > 1 ? 'Payer’s own share including guests' : 'Payer’s own share'
                }}
              } @else if (g.amount > 0) {
                {{ coordinator }} owes {{ name(payer) }} {{ format(g.amount) }}
              } @else {
                No payment due
              }
            </div>
          </section>
        }
      }
    </details>
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }
      summary {
        cursor: pointer;
        color: var(--accent);
        font-weight: 600;
        padding: 0.55rem 0;
        overflow-wrap: anywhere;
      }
      .breakdown {
        font-size: 0.83rem;
        line-height: 1.5;
        overflow-wrap: anywhere;
      }
      .allocation {
        padding: 0.75rem 0;
        border-top: 1px solid var(--line);
      }
      .total,
      .person {
        display: flex;
        justify-content: space-between;
        gap: 0.5rem;
        flex-wrap: wrap;
        font-variant-numeric: tabular-nums;
      }
      .total strong:last-child,
      .person span:last-child {
        margin-left: auto;
      }
      .intro,
      .explanation,
      small {
        color: var(--muted);
      }
      .intro {
        margin: 0.1rem 0 0.7rem;
      }
      .members {
        background: var(--bg);
        border-radius: 0.65rem;
        padding: 0 0.75rem;
        margin: 0.45rem 0;
      }
      .person {
        border-top: 1px solid var(--line);
        padding: 0.45rem 0;
      }
      .responsibility {
        font-weight: 600;
        margin-top: 0.25rem;
      }
    `,
  ],
})
export class ExpenseShares {
  readonly expense = input.required<Body>();
  readonly tripId = input.required<string>();
  readonly ownerId = input.required<string>();
  readonly names = input.required<Map<string, string>>();
  readonly groups = computed(() => expenseGroups(this.expense()));
  expanded = false;
  name(id: string) {
    return this.names().get(id) || 'Former participant';
  }
  format(value: number) {
    return money(value, this.expense()['currency']);
  }
}
