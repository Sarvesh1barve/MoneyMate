import { Component, ElementRef, ViewChild, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Store } from './store';
import { Body, Entry, Kind, Pending, Transfer } from './models';
import * as finance from './finance';
import { invitationLink, invitationToken } from './invitations';
import { TripExpenseSort, visibleTripExpenses } from './trip-expenses';
import { TripPlanner } from './trip-planner';

@Component({
  selector: 'mm-workspace',
  imports: [CommonModule, FormsModule, RouterLink, RouterLinkActive, TripPlanner],
  templateUrl: './workspace.html',
})
export class Workspace {
  readonly s = inject(Store);
  readonly route = inject(ActivatedRoute);
  readonly router = inject(Router);
  readonly f = finance;
  readonly year = new Date().getFullYear();
  readonly page = signal('home');
  readonly notice = signal('');
  readonly formError = signal('');
  readonly selectedTrip = signal('');
  readonly tripTab = signal('overview');
  tripExpenseSearch = '';
  tripExpensePayer = '';
  tripExpenseFrom = '';
  tripExpenseTo = '';
  tripExpenseSort: TripExpenseSort = 'added-newest';
  readonly saving = signal(false);
  readonly nav = [
    { id: 'home', label: 'Home', icon: '◈' },
    { id: 'transactions', label: 'Transactions', icon: '↔' },
    { id: 'accounts', label: 'Accounts', icon: '▣' },
    { id: 'budgets', label: 'Budgets', icon: '◴' },
    { id: 'trips', label: 'Trips', icon: '⌁' },
    { id: 'insights', label: 'Insights', icon: '▥' },
    { id: 'settings', label: 'Settings', icon: '⚙' },
  ];
  register = false;
  forgot = false;
  resetToken = '';
  email = '';
  password = '';
  resetConfirmPassword = '';
  name = '';
  search = '';
  filter = 'ALL';
  sort = 'newest';
  currencyFilter = '';
  categoryFilter = '';
  fromDate = '';
  toDate = '';
  joinCode = '';
  invitation = '';
  inviteBusy = false;
  remember = true;
  passkeyName = '';
  readonly passkeySupported = typeof PublicKeyCredential !== 'undefined' && !!navigator.credentials;
  private lastJoinAttempt = '';
  authOpen = false;
  draft: Body = {};
  editing?: Entry;
  kind: Kind = 'transaction';
  amountText = '';
  splitValues: Record<string, string> = {};
  selectedParts: Record<string, boolean> = {};
  @ViewChild('editor') editor!: ElementRef<HTMLDialogElement>;
  constructor() {
    this.route.data.subscribe((d) => this.page.set(d['page']));
    this.route.queryParamMap.subscribe((p) => {
      if (p.get('token') && this.page() === 'reset') {
        this.resetToken = p.get('token')!;
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { token: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
      if (p.get('trip')) this.selectedTrip.set(p.get('trip')!);
      if (p.get('invite')) {
        try {
          const token = invitationToken(p.get('invite')!);
          this.s.incomingInvite.set(token);
          sessionStorage.setItem('moneymate-invite', token);
          // Preserve across sign-in/registration, but remove the secret from visible history.
          void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { invite: null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
          });
        } catch (e) {
          this.notice.set((e as Error).message);
        }
      }
    });
    effect(() => {
      document.documentElement.dataset['theme'] = this.settings()?.body['theme'] || 'system';
      document.title = this.s.appName();
    });
    effect(() => {
      const token = this.s.incomingInvite(),
        user = this.s.user();
      if (token && user && this.s.ready() && this.s.authenticated() && !this.s.joining()) {
        const attempt = `${user.id}:${token}`;
        if (this.lastJoinAttempt !== attempt) {
          this.lastJoinAttempt = attempt;
          void this.acceptInvitation();
        }
      }
    });
  }
  rows(kind: string) {
    return finance.active(this.s.entries(), kind);
  }
  settings() {
    return this.rows('settings')[0];
  }
  currentTheme(): string {
    return this.settings()?.body['theme'] || 'system';
  }
  currency() {
    return this.settings()?.body['currency'] || 'INR';
  }
  amount(n: number, currency = this.currency()) {
    return finance.money(n, currency);
  }
  label(id: string) {
    if (id && id === this.trip()?.id) return 'Trip fund';
    return this.s.entries().find((e) => e.id === id)?.body['name'] || 'Unassigned';
  }
  transactions() {
    return this.rows('transaction')
      .filter(
        (e) =>
          (this.filter === 'ALL' || e.body['type'] === this.filter) &&
          (!this.currencyFilter || e.body['currency'] === this.currencyFilter) &&
          (!this.categoryFilter || e.body['categoryId'] === this.categoryFilter) &&
          (!this.fromDate || e.body['date'] >= this.fromDate) &&
          (!this.toDate || e.body['date'] <= this.toDate) &&
          `${e.body['description']} ${e.body['notes'] || ''} ${this.label(e.body['categoryId'])}`
            .toLowerCase()
            .includes(this.search.toLowerCase()),
      )
      .sort((a, b) =>
        this.sort === 'amount'
          ? b.body['amount'] - a.body['amount']
          : this.sort === 'oldest'
            ? a.body['date'].localeCompare(b.body['date'])
            : b.body['date'].localeCompare(a.body['date']),
      );
  }
  totals() {
    return finance.totals(this.s.entries(), this.currency());
  }
  totalBalance() {
    return this.rows('account')
      .filter((a) => a.body['currency'] === this.currency())
      .reduce((s, a) => s + finance.balance(a, this.s.entries()), 0);
  }
  upcoming() {
    return this.rows('transaction')
      .filter((e) => e.body['date'] > finance.today())
      .sort((a, b) => a.body['date'].localeCompare(b.body['date']))
      .slice(0, 5);
  }
  spending() {
    const sums = new Map<string, number>();
    for (const e of this.rows('transaction').filter(
      (e) =>
        e.body['type'] === 'EXPENSE' &&
        e.body['currency'] === this.currency() &&
        e.body['date'] <= finance.today(),
    )) {
      const name = this.label(e.body['categoryId']);
      sums.set(name, (sums.get(name) || 0) + e.body['amount']);
    }
    const max = Math.max(1, ...sums.values());
    return [...sums]
      .sort((a, b) => b[1] - a[1])
      .map(([name, amount]) => ({ name, amount, width: (amount / max) * 100 }));
  }
  trip() {
    return this.rows('trip').find((e) => e.id === this.selectedTrip()) || this.rows('trip')[0];
  }
  tripRows(kind: string) {
    return this.rows(kind).filter((e) => e.tripId === this.trip()?.id);
  }
  activeTripParticipants() {
    return this.tripRows('participant').filter((p) => p.body['active'] !== false);
  }
  searchPeople = '';
  deposits: Record<string, string> = {};
  perPerson = '';
  groupName(p: Entry) {
    return p.body['name'] + (p.body['guests'] ? ' +' + p.body['guests'] : '');
  }
  selectedCount() {
    return this.expenseParticipants().filter(p => this.selectedParts[p.id]).length;
  }
  selectAllPeople(selected: boolean) {
    for (const p of this.expenseParticipants()) this.selectedParts[p.id] = selected;
  }
  fundCash() {
    return -(this.balances().find(row => row.id === this.trip()?.id)?.net || 0);
  }
  fillFund() {
    return this.action(async () => {
      const unit = finance.minor(this.perPerson, this.tripCurrency());
      this.deposits = Object.fromEntries(this.activeTripParticipants().map(p =>
        [p.id, finance.major(unit * (1 + (p.body['guests'] || 0)), this.tripCurrency())]));
    });
  }
  collectFund() {
    const trip = this.trip()!;
    if (this.saving()) return;
    this.saving.set(true);
    const amounts = this.deposits;
    return this.action(async () => {
      const rows = this.activeTripParticipants().filter(p => this.deposits[p.id]?.trim())
        .map(p => ({from:p.id, to:trip.id, currency:this.tripCurrency(),
          amount:finance.minor(this.deposits[p.id], this.tripCurrency()), status:'Confirmed'}));
      if (!rows.length || rows.some(c => c.amount <= 0))
        throw Error('Enter positive amounts received. Leave unpaid rows blank.');
      for (const c of rows) {
        await this.s.save('settlement', c, trip.id);
        delete amounts[c.from];
      }
      this.perPerson = '';
    }, 'Contributions recorded. See Settlements for the ledger.').finally(() => this.saving.set(false));
  }
  expenseParticipants() {
    const previous = new Set<string>(
      this.editing && this.kind === 'expense'
        ? [
            this.draft['payerId'],
            ...(this.draft['parts'] || []).map((part: { participantId: string }) => part.participantId),
          ]
        : [],
    );
    return this.tripRows('participant').filter(
      (p) => p.body['active'] !== false || previous.has(p.id),
    );
  }
  tripExpenses() {
    return visibleTripExpenses(this.tripRows('expense'), {
      search: this.tripExpenseSearch,
      payerId: this.tripExpensePayer,
      fromDate: this.tripExpenseFrom,
      toDate: this.tripExpenseTo,
      sort: this.tripExpenseSort,
    });
  }
  clearTripExpenseFilters() {
    this.tripExpenseSearch = '';
    this.tripExpensePayer = '';
    this.tripExpenseFrom = '';
    this.tripExpenseTo = '';
  }
  tripTotal() {
    return this.tripRows('expense').reduce((s, e) => s + e.body['amount'], 0);
  }
  tripCurrency() {
    return this.trip()?.body['currency'] || this.currency();
  }
  balances() {
    return this.trip() ? finance.tripBalances(this.s.entries(), this.trip()!.id) : [];
  }
  suggestions() {
    return finance.settlements(this.balances());
  }
  balanceSentence(net: number) {
    if (net > 0) return `${this.amount(net, this.tripCurrency())} to receive`;
    if (net < 0) return `${this.amount(-net, this.tripCurrency())} to pay`;
    return 'Settled up';
  }
  splitDescription(method: string) {
    return (
      (
        {
          GROUP: 'Equal per person',
          EQUAL: 'Split equally',
          SELECTED: 'Split equally among selected people',
          EXACT: 'Split by exact amounts',
          PERCENT: 'Split by percentages',
          SHARES: 'Split by shares',
        } as Record<string, string>
      )[method] || 'Custom split'
    );
  }
  owner() {
    return this.trip()?.ownerId === this.s.user()?.id;
  }
  member(participant: string) {
    return this.s
      .members()
      .find((m) => m.tripId === this.trip()?.id && m.participantId === participant);
  }
  pending(id: string) {
    return this.s.pending().some((p) => p.operation.id === id);
  }
  conflicts() {
    return this.s
      .pending()
      .filter((p) => p.error)
      .filter((p, i, all) => all.findIndex((x) => x.operation.id === p.operation.id) === i);
  }
  progress(b: Body) {
    return Math.min(
      100,
      Math.round((finance.budgetSpent(b, this.s.entries()) / b['amount']) * 100),
    );
  }
  async action(fn: () => Promise<unknown>, success = '') {
    this.notice.set('');
    try {
      await fn();
      if (success) this.notice.set(success);
    } catch (e) {
      this.notice.set(e instanceof Error ? e.message : 'The action could not be completed.');
    }
  }
  async authenticate() {
    this.saving.set(true);
    await this.action(async () => {
      await this.s.login(this.email, this.password, this.name, this.register, this.remember);
      this.password = '';
      this.authOpen = false;
    }, 'Your workspace is ready.');
    this.saving.set(false);
  }
  async recoverPassword() {
    this.saving.set(true);
    await this.action(async () => {
      await this.s.requestPasswordReset(this.email);
    }, 'If this account exists, a reset link has been sent. Check your email.');
    this.saving.set(false);
  }
  async confirmPasswordReset() {
    if (this.password !== this.resetConfirmPassword) {
      this.notice.set('The new passwords do not match.');
      return;
    }
    this.saving.set(true);
    await this.action(async () => {
      await this.s.confirmPasswordReset(this.resetToken, this.password);
      this.password = '';
      this.resetConfirmPassword = '';
      this.resetToken = '';
      this.authOpen = true;
      await this.router.navigate(['/home'], { replaceUrl: true });
    }, 'Password changed. Sign in with your new password.');
    this.saving.set(false);
  }
  async authenticatePasskey() {
    this.saving.set(true);
    await this.action(async () => {
      await this.s.passkeyLogin(this.remember);
      this.authOpen = false;
    }, 'Signed in with your passkey.');
    this.saving.set(false);
  }
  async addPasskey() {
    this.saving.set(true);
    await this.action(
      () => this.s.addPasskey(this.passkeyName),
      'Passkey added. Use “Sign in with a passkey” next time.',
    );
    this.saving.set(false);
  }
  removeSignInMethod(kind: 'devices' | 'passkeys', id: string) {
    if (confirm('Remove this sign-in method? You can still sign in with your password.'))
      void this.action(() => this.s.removeSignInMethod(kind, id), 'Sign-in method removed.');
  }
  async logout() {
    if (
      !confirm(
        this.s.pending().length
          ? 'You have pending changes. Signing out deletes this device’s cache and unsynced changes. Continue?'
          : 'Sign out and clear this device’s cached financial data?',
      )
    )
      return;
    await this.action(() => this.s.logout());
  }
  open(kind: Kind, entry?: Entry, duplicate = false) {
    this.kind = kind;
    this.editing = duplicate ? undefined : entry;
    this.formError.set('');
    this.draft = entry
      ? structuredClone(entry.body)
      : {
          currency: this.currency(),
          date: finance.today(),
          startDate: finance.today(),
          type: 'EXPENSE',
          period: 'MONTH',
          method: 'EQUAL',
          groupType: 'Trip',
          openingBalance: 0,
        };
    this.amountText = entry
      ? finance.major(
          entry.body[kind === 'account' ? 'openingBalance' : 'amount'] || 0,
          entry.body['currency'] || this.currency(),
        )
      : '';
    if (kind === 'expense' || kind === 'settlement') this.draft['currency'] = this.tripCurrency();
    if (kind === 'expense') {
      const ownParticipant = this.s
        .members()
        .find((m) => m.tripId === this.trip()?.id && m.userId === this.s.user()?.id)?.participantId;
      if (this.draft['method'] === 'GROUP') this.draft['method'] = 'EQUAL';
      this.draft['payerId'] ||= ownParticipant || this.activeTripParticipants()[0]?.id;
      this.searchPeople = '';
      this.selectedParts = {};
      this.splitValues = {};
      for (const p of this.expenseParticipants()) {
        const old = this.draft['parts']?.find((x: any) => x.participantId === p.id);
        this.selectedParts[p.id] = entry ? !!old : true;
        this.splitValues[p.id] = old
          ? this.draft['method'] === 'EXACT'
            ? finance.major(old.value, this.tripCurrency())
            : this.draft['method'] === 'PERCENT'
              ? (old.value / 100).toString()
              : old.value.toString()
          : '1';
      }
    }
    this.editor.nativeElement.showModal();
  }
  close() {
    this.editor.nativeElement.close();
  }
  async submit() {
    this.formError.set('');
    this.saving.set(true);
    try {
      const b = structuredClone(this.draft);
      if (['transaction', 'expense', 'budget'].includes(this.kind))
        b['amount'] = finance.minor(this.amountText, b['currency']);
      if (this.kind === 'account')
        b['openingBalance'] = finance.minor(this.amountText || '0', b['currency']);
      if (this.kind === 'trip' && !this.editing) {
        b['ownerParticipantId'] = crypto.randomUUID();
        b['ownerName'] = this.s.user()!.name;
      }
      if (this.kind === 'participant') b['guests'] = Number(b['guests'] || 0);
      if (this.kind === 'expense') {
        const grouped = this.expenseParticipants().some(p => this.selectedParts[p.id] && p.body['guests']);
        if (['EQUAL', 'SELECTED'].includes(b['method']) && (grouped || this.editing?.body['method'] === 'GROUP'))
          b['method'] = 'GROUP';
        const previous = this.editing?.body;
        const sizes = new Map<string,number>();
        if (previous && ['GROUP','EQUAL','SELECTED'].includes(previous['method']))
          for (const part of previous['parts'])
            sizes.set(part.participantId, previous['method'] === 'GROUP' ? part.value : 1);
        b['parts'] = this.expenseParticipants()
          .filter((p) => this.selectedParts[p.id])
          .map((p) => ({
            participantId: p.id,
            value: b['method'] === 'GROUP'
              ? sizes.get(p.id) ?? (1 + (p.body['guests'] || 0))
              : b['method'] === 'EXACT'
                ? finance.minor(this.splitValues[p.id], b['currency'])
                : b['method'] === 'PERCENT'
                  ? finance.minor(this.splitValues[p.id], 'INR')
                  : Number(this.splitValues[p.id]),
          }));
      }
      const entry = await this.s.save(
        this.kind,
        b,
        ['expense', 'participant', 'settlement'].includes(this.kind) ? this.trip()!.id : null,
        this.editing,
      );
      if (this.kind === 'trip') {
        this.selectTrip(entry.id);
        this.tripTab.set('overview');
      }
      this.close();
      this.notice.set('Saved on this device. Changes synchronize when the server is reachable.');
    } catch (e) {
      this.formError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  remove(entry: Entry) {
    if (confirm(`Delete this ${entry.kind}? Its deletion will synchronize to the server.`))
      void this.action(() => this.s.remove(entry), 'Deleted.');
  }
  setParticipantActive(entry: Entry, active: boolean) {
    const verb = active ? 'Restore' : 'Remove';
    const detail = active
      ? 'Restore this person to future splits?'
      : 'Remove this person from future splits? Past expenses and balances will remain.';
    if (confirm(detail))
      void this.action(
        () => this.s.save('participant', { ...entry.body, active }, entry.tripId, entry),
        `${verb}d ${entry.body['name']}. Changes synchronize when the server is reachable.`,
      );
  }
  async share(text: string) {
    if (navigator.share) {
      try {
        await navigator.share({ title: this.s.appName(), text });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    await navigator.clipboard.writeText(text);
    this.notice.set('Copied to clipboard.');
  }
  selectTrip(id: string) {
    this.deposits = {};
    this.perPerson = "";
    this.selectedTrip.set(id);
    this.invitation = '';
    this.clearTripExpenseFilters();
    this.tripExpenseSort = 'added-newest';
    void this.router.navigate(['/trips'], { queryParams: { trip: id }, replaceUrl: true });
  }
  async invite(participant: string | null = null) {
    this.inviteBusy = true;
    await this.action(async () => {
      await this.s.sync();
      const result = await this.s.invite(this.trip()!.id, participant);
      this.invitation = invitationLink(result.token, location);
    }, 'Link ready. Share it with one person; opening it adds them after sign-in. Expires in 24 hours.');
    this.inviteBusy = false;
  }
  async join() {
    await this.action(async () => {
      this.s.incomingInvite.set(invitationToken(this.joinCode));
      sessionStorage.setItem('moneymate-invite', this.s.incomingInvite());
      this.lastJoinAttempt = `${this.s.user()?.id}:${this.s.incomingInvite()}`;
      await this.acceptInvitation();
    });
  }
  async acceptInvitation() {
    if (this.s.joining() || !this.s.authenticated()) return;
    this.s.joining.set(true);
    await this.action(async () => {
      const trip = await this.s.join(this.s.incomingInvite());
      this.cancelInvitation();
      this.selectTrip(trip);
      this.tripTab.set('overview');
      this.authOpen = false;
    }, 'You’ve joined the trip. Your participant is ready.');
    this.s.joining.set(false);
  }
  cancelInvitation() {
    this.s.incomingInvite.set('');
    this.joinCode = '';
    sessionStorage.removeItem('moneymate-invite');
  }
  async revoke(user: string) {
    if (
      confirm(
        'Remove this member’s access? Their named participant and history remain. Previously downloaded data cannot be remotely erased from an offline device.',
      )
    )
      await this.action(() => this.s.revoke(this.trip()!.id, user), 'Member access revoked.');
  }
  async recordSettlement(t: Transfer) {
    await this.action(
      () =>
        this.s.save(
          'settlement',
          { ...t, currency: this.tripCurrency(), status: 'Pending' },
          this.trip()!.id,
        ),
      'Settlement recorded as Pending.',
    );
  }
  async settlementStatus(e: Entry, status: string) {
    await this.action(
      () => this.s.save('settlement', { ...e.body, status }, e.tripId, e),
      `Settlement saved as ${status}.`,
    );
  }
  canStatus(e: Entry, status: string) {
    const member = this.s
      .members()
      .find((m) => m.tripId === e.tripId && m.userId === this.s.user()?.id);
    return this.owner() || member?.participantId === e.body[status === 'Confirmed' ? 'to' : 'from'];
  }
  settlementExists(t: Transfer) {
    return this.tripRows('settlement').some(
      (e) =>
        ['Pending', 'Paid'].includes(e.body['status']) &&
        e.body['from'] === t.from &&
        e.body['to'] === t.to,
    );
  }
  summary() {
    const text = `${this.trip()!.body['name']} · ${this.s.appName()}\n${this.balances()
      .map(
        (b) =>
          `${this.label(b.id)}: paid ${this.amount(b.paid, this.tripCurrency())}, share ${this.amount(b.owed, this.tripCurrency())}, net ${this.amount(b.net, this.tripCurrency())}`,
      )
      .join('\n')}\nSuggested settlements:\n${this.suggestions()
      .map(
        (t) =>
          `${this.label(t.from)} → ${this.label(t.to)}: ${this.amount(t.amount, this.tripCurrency())}`,
      )
      .join('\n')}\nThis summary does not grant access to the trip.`;
    void this.action(() => this.share(text));
  }
  async saveSettings(theme: string, currency: string) {
    await this.action(() => this.s.save('settings', { theme, currency }, null, this.settings()));
  }
  shareInvitation() {
    void this.action(async () => {
      if (navigator.share) {
        try {
          await navigator.share({
            title: `Join ${this.trip()?.body['name'] || 'my trip'} in ${this.s.appName()}`,
            url: this.invitation,
          });
          return;
        } catch (error) {
          if ((error as Error).name === 'AbortError') return;
        }
      }
      await navigator.clipboard.writeText(this.invitation);
      this.notice.set('Invitation link copied.');
    });
  }
  copyInvitation() {
    void this.action(
      () => navigator.clipboard.writeText(this.invitation),
      'Invitation link copied.',
    );
  }
  actionLoadSignInMethods() {
    void this.action(() => this.s.loadSignInMethods());
  }
  copyDraft(p: Pending) {
    void this.action(() => this.share(JSON.stringify(p.operation.body, null, 2)));
  }
  async resolve(p: Pending, keep: boolean) {
    if (
      keep &&
      !confirm(
        'Apply your draft over the latest server version? Review both versions before continuing.',
      )
    )
      return;
    await this.action(() => this.s.resolve(p, keep));
  }
  export() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            user: this.s.user()?.email,
            personal: this.s.entries().filter((e) => !e.tripId && e.kind !== 'trip'),
            pending: this.s
              .pending()
              .filter((p) => !p.operation.tripId && p.operation.kind !== 'trip'),
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = `MoneyMate-personal-${finance.today()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
