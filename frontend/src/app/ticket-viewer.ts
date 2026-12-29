import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  input,
  output,
  signal,
} from '@angular/core';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { TicketFile } from './models';

@Component({
  selector: 'mm-ticket-viewer',
  template: `
    <dialog #viewer aria-labelledby="ticket-viewer-title" (cancel)="closed.emit()">
      <div class="section-heading">
        <h2 id="ticket-viewer-title">{{ ticket().file.name }}</h2>
        <button (click)="closed.emit()" aria-label="Close ticket">Close</button>
      </div>
      <p class="muted">Saved on this device · available without internet</p>
      @if (error()) {
        <p class="error" role="alert">{{ error() }}</p>
      }
      @if (pdf) {
        <div class="row-actions">
          <button (click)="change(-1)" [disabled]="busy() || page() === 1">Previous page</button>
          <span role="status">Page {{ page() }} of {{ pages() }}</span>
          <button (click)="change(1)" [disabled]="busy() || page() === pages()">Next page</button>
          <button (click)="zoomBy(-0.25)" [disabled]="busy() || zoom() <= 0.5">Zoom out</button>
          <button (click)="zoomBy(0.25)" [disabled]="busy() || zoom() >= 3">Zoom in</button>
        </div>
      }
      @if (busy()) {
        <p role="status">Opening saved ticket…</p>
      }
      <div class="ticket-surface">
        <canvas #canvas [hidden]="!pdf || !!error()" aria-label="Ticket PDF page"></canvas>
        @if (imageUrl()) {
          <img [src]="imageUrl()" [alt]="ticket().file.name" />
        }
      </div>
      @if (pageText()) {
        <details>
          <summary>Page text</summary>
          <p class="page-text">{{ pageText() }}</p>
        </details>
      }
      <p><button (click)="download()">Download saved copy</button></p>
    </dialog>
  `,
  styles: [
    `
      dialog {
        width: min(96vw, 960px);
        max-width: 96vw;
      }
      h2 {
        overflow-wrap: anywhere;
        min-width: 0;
      }
      .ticket-surface {
        overflow: auto;
        max-height: 65vh;
        margin-top: 1rem;
        background: #eee;
      }
      canvas {
        display: block;
      }
      canvas[hidden] {
        display: none;
      }
      img {
        display: block;
        max-width: 100%;
        height: auto;
      }
      .page-text {
        white-space: pre-wrap;
      }
    `,
  ],
})
export class TicketViewer implements AfterViewInit, OnDestroy {
  readonly ticket = input.required<{ file: TicketFile; blob: Blob }>();
  readonly closed = output<void>();
  readonly busy = signal(true);
  readonly error = signal('');
  readonly page = signal(1);
  readonly pages = signal(0);
  readonly zoom = signal(1);
  readonly imageUrl = signal('');
  readonly pageText = signal('');
  pdf?: PDFDocumentProxy;
  private loading?: PDFDocumentLoadingTask;
  private destroyed = false;
  @ViewChild('viewer', { static: true }) dialog!: ElementRef<HTMLDialogElement>;
  @ViewChild('canvas', { static: true }) canvas!: ElementRef<HTMLCanvasElement>;

  async ngAfterViewInit() {
    this.dialog.nativeElement.showModal();
    try {
      const { file, blob } = this.ticket();
      if (file.mediaType !== 'application/pdf') {
        this.imageUrl.set(URL.createObjectURL(new Blob([blob], { type: file.mediaType })));
        return;
      }
      const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
      if (this.destroyed) return;
      lib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs/pdf.worker.min.mjs',
        document.baseURI,
      ).href;
      const data = new Uint8Array(await blob.arrayBuffer());
      if (this.destroyed) return;
      this.loading = lib.getDocument({
        data,
        enableXfa: false,
        stopAtErrors: true,
        cMapUrl: new URL('pdfjs/cmaps/', document.baseURI).href,
        standardFontDataUrl: new URL('pdfjs/standard_fonts/', document.baseURI).href,
        wasmUrl: new URL('pdfjs/wasm/', document.baseURI).href,
        iccUrl: new URL('pdfjs/iccs/', document.baseURI).href,
      });
      this.pdf = await this.loading.promise;
      if (this.destroyed) return;
      this.pages.set(this.pdf.numPages);
      await this.render();
    } catch {
      if (!this.destroyed)
        this.error.set(
          'This PDF could not be previewed. Password-protected or damaged PDFs may need another reader. Download the saved copy to open it there.',
        );
    } finally {
      this.busy.set(false);
    }
  }
  async render() {
    if (!this.pdf || this.destroyed) return;
    this.busy.set(true);
    try {
      const page = await this.pdf.getPage(this.page());
      if (this.destroyed) return;
      const natural = page.getViewport({ scale: 1 });
      const width = Math.max(250, Math.min(850, this.dialog.nativeElement.clientWidth - 48));
      const scale = (width / natural.width) * this.zoom();
      const density = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(8_000_000 / (natural.width * natural.height * scale * scale)),
      );
      const viewport = page.getViewport({ scale: scale * density });
      const canvas = this.canvas.nativeElement;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${viewport.width / density}px`;
      canvas.style.height = `${viewport.height / density}px`;
      await page.render({ canvas, viewport }).promise;
      if (this.destroyed) return;
      const text = await page.getTextContent();
      this.pageText.set(text.items.map((item) => ('str' in item ? item.str : '')).join(' '));
    } catch {
      if (!this.destroyed)
        this.error.set('This page could not be displayed. You can still download the saved copy.');
    } finally {
      this.busy.set(false);
    }
  }
  change(direction: number) {
    this.page.update((p) => p + direction);
    void this.render();
  }
  zoomBy(step: number) {
    this.zoom.update((z) => z + step);
    void this.render();
  }
  download() {
    const url = URL.createObjectURL(this.ticket().blob),
      link = document.createElement('a');
    link.href = url;
    link.download = this.ticket().file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  ngOnDestroy() {
    this.destroyed = true;
    if (this.imageUrl()) URL.revokeObjectURL(this.imageUrl());
    void this.loading?.destroy();
    this.dialog.nativeElement.close();
  }
}
