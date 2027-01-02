import { Directive, ElementRef, inject, OnDestroy } from '@angular/core';

// The select remains the form control, including Angular's ngValue mapping.
@Directive({
  selector: 'select',
  host: {
    '(mousedown)': 'press($event)',
    '(touchend)': 'touch($event)',
    '(click)': 'show($event)',
    '(keydown)': 'key($event)',
    'aria-haspopup': 'dialog',
  },
})
export class Choice implements OnDestroy {
  private select: HTMLSelectElement = inject(ElementRef).nativeElement;
  private panel?: HTMLDialogElement;
  private start = 0;
  private scrolled = false;
  constructor() {
    this.select.addEventListener(
      'touchstart',
      (event) => {
        this.start = event.touches[0].clientY;
        this.scrolled = false;
      },
      { passive: true },
    );
    this.select.addEventListener(
      'touchmove',
      (event) => {
        if (Math.abs(event.touches[0].clientY - this.start) > 8) this.scrolled = true;
      },
      { passive: true },
    );
  }
  press(event: MouseEvent) {
    event.preventDefault();
    this.select.focus({ preventScroll: true });
  }
  touch(event: TouchEvent) {
    if (!this.scrolled) this.show(event);
  }
  key(event: KeyboardEvent) {
    if ([' ', 'Enter', 'ArrowDown', 'ArrowUp', 'F4'].includes(event.key)) this.show(event);
  }
  ngOnDestroy() {
    this.panel?.remove();
  }
  show(event: Event) {
    event.preventDefault();
    const select = this.select;
    if (select.disabled || this.panel?.open) return;
    const box = select.getBoundingClientRect();
    const panel = (this.panel = document.createElement('dialog'));
    panel.className = 'choice-panel';
    const title = document.createElement('strong');
    title.textContent =
      select.labels?.[0]?.firstChild?.textContent?.trim() ||
      select.getAttribute('aria-label') ||
      'Choose an option';
    title.id = 'choice-heading';
    panel.setAttribute('aria-labelledby', title.id);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    close.onclick = () => panel.close();
    const head = document.createElement('header');
    head.append(title, close);
    panel.append(head);
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Search options';
    search.setAttribute('aria-label', 'Search options');
    if (select.options.length > 7) panel.append(search);
    const list = document.createElement('div');
    list.className = 'choice-list';
    panel.append(list);
    const options = Array.from(select.options).filter((o) => !o.hidden);
    const buttons = options.map((option) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = option.disabled;
      button.textContent = option.label;
      button.setAttribute('aria-pressed', String(option.selected));
      button.onclick = () => {
        if (!select.contains(option)) return panel.close();
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        panel.close();
      };
      list.append(button);
      return button;
    });
    const empty = document.createElement('p');
    empty.textContent = 'No matches';
    list.append(empty);
    search.oninput = () => {
      for (const btn of buttons)
        btn.hidden = !btn.textContent?.toLowerCase().includes(search.value.trim().toLowerCase());
      empty.hidden = buttons.some((b) => !b.hidden);
    };
    empty.hidden = buttons.length > 0;
    panel.onkeydown = (e) => {
      const visible = buttons.filter((b) => !b.hidden && !b.disabled);
      if (!visible.length) return;
      if (e.key === 'Enter' && e.target === search) {
        e.preventDefault();
        visible[0].click();
      }
      if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const i = visible.indexOf(document.activeElement as HTMLButtonElement);
        visible[(i + (e.key === 'ArrowUp' ? -1 : 1) + visible.length) % visible.length].focus();
      }
    };
    panel.onclick = (e) => {
      const r = panel.getBoundingClientRect();
      if (
        e.target === panel &&
        (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      )
        panel.close();
    };
    panel.onclose = () => {
      panel.remove();
      select.focus({ preventScroll: true });
    };
    document.body.append(panel);
    panel.showModal();
    if (!matchMedia('(max-width:600px)').matches || buttons.length <= 7) {
      const w = Math.min(innerWidth - 24, Math.max(260, box.width));
      const h = panel.offsetHeight;
      const y = box.bottom + h + 12 <= innerHeight ? box.bottom + 4 : box.top - h - 4;
      panel.style.width = w + 'px';
      panel.style.left = Math.max(12, Math.min(box.left, innerWidth - w - 12)) + 'px';
      panel.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
      panel.style.bottom = 'auto';
    }
    (search.isConnected
      ? search
      : buttons.find((b) => b.getAttribute('aria-pressed') === 'true') || buttons[0] || close
    ).focus();
  }
}
