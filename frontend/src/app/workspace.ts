import { Family, familyPlan, familyError } from './families';
import { ExpenseShares } from './expense-shares';
import { Choice } from './choice';
import { Component, ElementRef, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Store } from './store';
import { Body, Entry, Kind, Part, Pending, Transfer } from './models';
import { fundLedger, target, revisedSplit } from './trip-fund';
import * as finance from './finance';
import { invitationLink, invitationToken } from './invitations';
import { TripExpenseSort, visibleTripExpenses } from './trip-expenses';
import { TripPlanner } from './trip-planner';

@Component({
  selector: 'mm-workspace',
  imports: [
    ExpenseShares,
    Choice,
    CommonModule,
    FormsModule,
    RouterLink,
    RouterLinkActive,
    TripPlanner,
  ],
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
  readonly participantNames = computed(
    () => new Map(this.tripRows('participant').map((p) => [p.id, String(p.body['name'])])),
  );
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
    return this.expenseParticipants().filter((p) => this.selectedParts[p.id]).length;
  }
  selectAllPeople(selected: boolean) {
    for (const p of this.expenseParticipants()) this.selectedParts[p.id] = selected;
  }
  fundCash() {
    return -(this.balances().find((row) => row.id === this.trip()?.id)?.net || 0);
  }
  collector = '';
  destination = '';
  moveAmount = '';
  customTargets: Record<string, string> = {};
  readonly fundState = computed(() =>
    this.trip()
      ? fundLedger(this.trip()!, this.tripRows('settlement'), this.tripRows('expense'))
      : null,
  );
  ledger() {
    return this.fundState()!;
  }
  expected(person: Entry) {
    return target(this.trip()!, person);
  }
  received(id: string) {
    return this.ledger().received.get(id) || 0;
  }
  held(id: string) {
    return this.ledger().held.get(id) || 0;
  }
  defaultHolder() {
    return this.trip()!.body['ownerParticipantId'];
  }
  configureFund() {
    const trip = this.trip()!;
    this.collector = this.defaultHolder();
    this.deposits = {};
    this.destination = '';
    this.moveAmount = '';
    this.perPerson = finance.major(trip.body['fundRate'] || 0, this.tripCurrency());
    this.customTargets = Object.fromEntries(
      Object.entries(trip.body['targets'] || {}).map(([id, v]) => [
        id,
        finance.major(Number(v), this.tripCurrency()),
      ]),
    );
  }
  fundPlan() {
    const trip = this.trip()!;
    const rate = finance.minor(this.perPerson || '0', this.tripCurrency());
    const targets: Record<string, number> = {};
    for (const [id, v] of Object.entries(this.customTargets))
      if (v?.trim()) targets[id] = finance.minor(v, this.tripCurrency());
    if (rate < 0 || rate > finance.MAX_MONEY / 100 || Object.values(targets).some((v) => v < 0))
      throw Error('Check the contribution amounts.');
    return { ...trip.body, fundRate: rate, targets };
  }
  savePlan() {
    return this.action(async () => {
      const trip = this.trip()!;
      await this.s.save('trip', this.fundPlan(), null, trip);
    }, 'Contribution targets saved.');
  }
  moveCash() {
    return this.action(async () => {
      const trip = this.trip()!;
      const from = this.collector || this.defaultHolder(),
        to = this.destination;
      const amount = finance.minor(this.moveAmount, this.tripCurrency());
      if (!to || from === to || amount <= 0 || amount > this.held(from))
        throw Error('Choose another holder and an amount within the available cash.');
      const moves = [...(trip.body['moves'] || []), { from, to, amount, date: finance.today() }];
      await this.s.save('trip', { ...trip.body, moves }, null, trip);
      this.moveAmount = '';
    }, 'Fund transfer recorded.');
  }
  fillFund() {
    return this.action(async () => {
      const trip = { ...this.trip()!, body: this.fundPlan() };
      this.deposits = Object.fromEntries(
        this.activeTripParticipants().map((p) => {
          const due = target(trip, p) - this.received(p.id);
          return [p.id, due > 0 ? finance.major(due, this.tripCurrency()) : ''];
        }),
      );
    });
  }
  collectFund() {
    const trip = this.trip()!;
    if (this.saving()) return;
    this.saving.set(true);
    const amounts = this.deposits;
    return this.action(async () => {
      const plan = this.fundPlan();
      const rows = this.activeTripParticipants()
        .filter((p) => amounts[p.id]?.trim())
        .map((p) => ({
          from: p.id,
          to: trip.id,
          currency: this.tripCurrency(),
          holderId: this.collector || this.defaultHolder(),
          amount: finance.minor(amounts[p.id], this.tripCurrency()),
          status: 'Confirmed',
        }));
      if (!rows.length || rows.some((c) => c.amount <= 0))
        throw Error('Enter positive amounts received. Leave unpaid rows blank.');
      const changed =
        plan.fundRate !== trip.body['fundRate'] ||
        JSON.stringify(plan.targets) !== JSON.stringify(trip.body['targets']);
      await this.s.saveReceipts(trip, changed ? plan : null, rows);
      for (const c of rows) delete amounts[c.from];
    }, 'Contributions recorded. See Settlements for the ledger.').finally(() =>
      this.saving.set(false),
    );
  }
  expenseParticipants() {
    const previous = new Set<string>(
      this.editing && this.kind === 'expense'
        ? [
            this.draft['payerId'],
            ...(this.draft['parts'] || []).map(
              (part: { participantId: string }) => part.participantId,
            ),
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
  readonly families = computed<Family[]>(() => this.trip()?.body['families'] || []);
  readonly familyView = computed(() => familyPlan(this.balances(), this.families()));
  readonly openPayments = computed(() =>
    this.tripRows('settlement').filter((e) => ['Pending', 'Paid'].includes(e.body['status'])),
  );
  familyDraft: Family[] | null = null;
  editingTrip?: Entry;
  familyBusy = signal(false);
  familyNotice = signal('');
  familyMessage = signal('');
  startFamilies(add = false) {
    this.editingTrip = this.trip();
    this.familyDraft = structuredClone(this.families());
    this.familyNotice.set('');
    this.familyMessage.set('');
    if (add) this.addFamily();
  }
  addFamily() {
    this.familyDraft!.push({ name: '', coordinatorId: '', members: [] });
  }
  inAnotherFamily(group: Family, id: string) {
    return this.familyDraft!.some((f) => f !== group && f.members.includes(id));
  }
  toggleFamily(group: Family, id: string, checked: boolean) {
    if (checked) group.members.push(id);
    else group.members = group.members.filter((p) => p !== id);
    if (!group.members.includes(group.coordinatorId)) group.coordinatorId = group.members[0] || '';
  }
  familyPreview() {
    const draft = this.familyDraft!;
    const error = familyError(draft, this.activeTripParticipants());
    if (error) return { error, plan: null, review: [] };
    const plan = familyPlan(this.balances(), draft);
    return { error: '', plan, review: this.openPayments().filter((e) => plan.review(e.body)) };
  }
  async saveFamilies() {
    const trip = this.editingTrip,
      draft = this.familyDraft;
    if (!trip || !draft || !this.owner() || this.familyBusy()) return;
    this.familyBusy.set(true);
    this.familyNotice.set('');
    try {
      if (this.trip()?.id !== trip.id || this.trip()?.version !== trip.version)
        throw Error('The trip changed. Close the editor and review it again.');
      const preview = this.familyPreview();
      if (preview.error) throw Error(preview.error);
      const families = draft.map((f) => ({ ...f, name: f.name.trim() }));
      await this.s.save('trip', { ...trip.body, families }, null, trip);
      this.familyDraft = null;
      this.familyMessage.set('Families saved. Wait for Synced before paying.');
    } catch (e) {
      this.familyNotice.set((e as Error).message);
    } finally {
      this.familyBusy.set(false);
    }
  }
  readonly individualNet = computed(() => new Map(this.balances().map((b) => [b.id, b.net])));
  participantNet(id: string) {
    return this.individualNet().get(id) || 0;
  }
  readonly familyNames = computed(
    () =>
      new Map(this.tripRows('participant').map((person) => [person.id, this.groupName(person)])),
  );
  familyPerson(id: string) {
    return this.familyNames().get(id) || this.label(id);
  }
  familyLabel(id: string, groups = this.families()) {
    const family = groups.find((f) => f.coordinatorId === id);
    return family ? family.name + ' (' + this.label(id) + ')' : this.label(id);
  }
  suggestions() {
    return this.familyView().transfers;
  }
  readonly reviewRequired = computed(() => this.openPayments().some((e) => this.stale(e)));
  stale(e: Entry) {
    return this.familyView().review(e.body);
  }
  overlaps(t: Transfer) {
    return this.openPayments().some(
      (e) =>
        this.stale(e) &&
        [e.body['from'], e.body['to']].some((id) => {
          const holder = this.familyView().byMember.get(id)?.coordinatorId || id;
          return holder === t.from || holder === t.to;
        }),
    );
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
    this.scope = 'future';
    this.reviewId = entry?.id || crypto.randomUUID();
    this.reviewSelected = {};
    this.adjustments = {};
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
      this.draft['holderId'] ||= this.defaultHolder();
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
  scope = 'future';
  reviewId = '';
  reviewSelected: Record<string, boolean> = {};
  adjustments: Record<string, Record<string, string>> = {};
  historyRows() {
    return this.tripRows('expense');
  }
  manual(e: Entry) {
    return ['PERCENT', 'EXACT', 'SHARES'].includes(e.body['method']);
  }
  included(e: Entry) {
    return this.scope === 'all' || this.reviewSelected[e.id];
  }
  reviewPeople(e: Entry) {
    return [
      ...new Set<string>([...e.body['parts'].map((p: any) => p.participantId), this.reviewId]),
    ];
  }
  initialPart(e: Entry, id: string) {
    const n = e.body['parts'].find((p: any) => p.participantId === id)?.value ?? 0;
    return e.body['method'] === 'EXACT'
      ? finance.major(n, this.tripCurrency())
      : e.body['method'] === 'PERCENT'
        ? String(n / 100)
        : String(n);
  }
  updatePart(e: Entry, id: string, value: string) {
    (this.adjustments[e.id] ||= {})[id] = value;
  }
  revision(e: Entry) {
    const values = Object.fromEntries(
      this.reviewPeople(e).map((id) => [
        id,
        this.adjustments[e.id]?.[id] ?? this.initialPart(e, id),
      ]),
    );
    return revisedSplit(e.body, this.reviewId, 1 + Number(this.draft['guests'] || 0), values);
  }
  review() {
    const changes: Entry[] = [];
    const labels: Record<string, string> = {};
    const delta = new Map<string, number>();
    let error = '';
    for (const e of this.historyRows().filter((e) => this.included(e))) {
      try {
        if (this.manual(e) && !this.adjustments[e.id])
          throw Error('Adjust the custom split first.');
        const body = this.revision(e);
        const lines = [];
        for (const id of this.reviewPeople(e)) {
          const share = (b: Body) =>
            b['allocations'].find((a: any) => a.participantId === id)?.amount || 0;
          const before = share(e.body),
            after = share(body);
          const name = id === this.reviewId ? this.draft['name'] || 'New person' : this.label(id);
          lines.push(
            name +
              ' ' +
              this.amount(before, this.tripCurrency()) +
              ' → ' +
              this.amount(after, this.tripCurrency()),
          );
          delta.set(id, (delta.get(id) || 0) + before - after);
        }
        labels[e.id] = lines.join(' · ');
        changes.push({ ...e, body });
      } catch (err) {
        labels[e.id] = (err as Error).message;
        error = 'Review the highlighted amounts before saving.';
      }
    }
    const balances = this.balances().map((row) => ({ ...row }));
    if (!this.editing) balances.push({ id: this.reviewId, paid: 0, owed: 0, net: 0 });
    const summary = balances
      .filter((r) => delta.get(r.id))
      .map(
        (row) =>
          (row.id === this.reviewId ? this.draft['name'] || 'New person' : this.label(row.id)) +
          ': ' +
          this.balanceSentence(row.net) +
          ' → ' +
          this.balanceSentence(row.net + delta.get(row.id)!),
      );
    return { changes, labels, summary, error };
  }
  async applyReview(body: Body) {
    const review = this.review();
    if (review.error || !review.changes.length)
      throw Error(review.error || 'Select at least one expense.');
    if (
      !confirm(
        'Apply these revised shares to ' +
          review.changes.length +
          ' shared expenses? Confirmed payments will still count.',
      )
    )
      throw Error('Review your selections.');
    const now = new Date().toISOString();
    const person: Entry = this.editing
      ? { ...this.editing, body }
      : {
          id: this.reviewId,
          body,
          kind: 'participant',
          tripId: this.trip()!.id,
          version: 0,
          deleted: false,
          ownerId: this.s.user()!.id,
          createdAt: now,
          updatedAt: now,
        };
    await this.s.saveReview(person, review.changes);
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
      if (this.kind === 'participant') {
        b['guests'] = Number(b['guests'] || 0);
        if (!Number.isInteger(b['guests']) || b['guests'] < 0 || b['guests'] > 99)
          throw Error('Enter 0–99 additional guests.');
      }
      if (this.kind === 'expense') {
        const grouped = this.expenseParticipants().some(
          (p) => this.selectedParts[p.id] && p.body['guests'],
        );
        if (
          ['EQUAL', 'SELECTED'].includes(b['method']) &&
          (grouped || this.editing?.body['method'] === 'GROUP')
        )
          b['method'] = 'GROUP';
        const previous = this.editing?.body;
        const sizes = new Map<string, number>();
        if (previous && ['GROUP', 'EQUAL', 'SELECTED'].includes(previous['method']))
          for (const part of previous['parts'])
            sizes.set(part.participantId, previous['method'] === 'GROUP' ? part.value : 1);
        b['parts'] = this.expenseParticipants()
          .filter((p) => this.selectedParts[p.id])
          .map((p) => ({
            headcount:
              b['method'] === 'GROUP'
                ? (sizes.get(p.id) ?? 1 + (p.body['guests'] || 0))
                : (previous?.['parts']?.find((part: Part) => part.participantId === p.id)
                    ?.headcount ??
                  sizes.get(p.id) ??
                  1 + (p.body['guests'] || 0)),
            participantId: p.id,
            value:
              b['method'] === 'GROUP'
                ? (sizes.get(p.id) ?? 1 + (p.body['guests'] || 0))
                : b['method'] === 'EXACT'
                  ? finance.minor(this.splitValues[p.id], b['currency'])
                  : b['method'] === 'PERCENT'
                    ? finance.minor(this.splitValues[p.id], 'INR')
                    : Number(this.splitValues[p.id]),
          }));
      }
      if (this.kind === 'participant' && this.scope !== 'future') {
        await this.applyReview(b);
        this.close();
        this.notice.set('Updated splits saved. Review sync status for conflicts.');
        return;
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
    if (!active && this.familyView().byMember.has(entry.id)) {
      this.notice.set('Remove this person from their family in Settlements first.');
      return;
    }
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
    this.familyDraft = null;
    this.familyMessage.set('');
    this.collector = '';
    this.customTargets = {};
    this.deposits = {};
    this.perPerson = '';
    this.selectedTrip.set(id);
    if (this.trip()) this.configureFund();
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
    if (this.settlementExists(t) || this.overlaps(t)) return;
    await this.action(
      () =>
        this.s.save(
          'settlement',
          {
            ...t,
            familyRoute: this.familyView().route(t.from, t.to),
            currency: this.tripCurrency(),
            status: 'Pending',
            holderId: this.collector || this.defaultHolder(),
          },
          this.trip()!.id,
        ),
      'Settlement recorded as Pending.',
    );
  }
  async settlementStatus(e: Entry, status: string) {
    const body = { ...e.body, status };
    if (status !== 'Cancelled' && this.stale(e)) {
      if (!this.familyView().valid(e.body)) return;
      if (
        !confirm(
          'The family changed. Review this payment before continuing: ' +
            this.familyLabel(e.body['from']) +
            ' → ' +
            this.familyLabel(e.body['to']) +
            ' · ' +
            this.amount(e.body['amount'], this.tripCurrency()) +
            '. Continue?',
        )
      )
        return;
      Object.assign(body, { familyRoute: this.familyView().route(e.body['from'], e.body['to']) });
    }
    await this.action(
      () => this.s.save('settlement', body, e.tripId, e),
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
    const text = `${this.trip()!.body['name']} · ${this.s.appName()}\n${this.familyView()
      .totals.map(
        (b) => `${this.familyLabel(b.id)}: net ${this.amount(b.net, this.tripCurrency())}`,
      )
      .join(
        '\n',
      )}\nSuggested settlements:${this.reviewRequired() ? ' Review outstanding payments before paying.' : ''}\n${this.suggestions()
      .map(
        (t) =>
          `${this.familyLabel(t.from)} → ${this.familyLabel(t.to)}: ${this.amount(t.amount, this.tripCurrency())}`,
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
