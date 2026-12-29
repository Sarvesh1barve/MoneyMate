import { Component, ElementRef, ViewChild, effect, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Store } from './store';
import { Body, Entry } from './models';
import { mapsUrl, planningRows, planTypes } from './trip-planning';
import { today } from './finance';

interface TicketFile {
  id: string;
  name: string;
  size: number;
}

@Component({
  selector: 'mm-trip-planner',
  imports: [CommonModule, FormsModule],
  templateUrl: './trip-planner.html',
  styleUrl: './trip-planner.css',
})
export class TripPlanner {
  readonly tripId = input.required<string>();
  readonly s = inject(Store);
  readonly types = planTypes;
  readonly maps = mapsUrl;
  readonly notice = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly fileBusy = signal(false);
  readonly files = signal<TicketFile[]>([]);
  readonly fileError = signal('');
  readonly filePlan = signal<Entry | null>(null);
  readonly fileLoaded = signal(false);
  type = '';
  search = '';
  draft: Body = {};
  editing?: Entry;
  selectedFile?: File;
  uploadId = '';
  @ViewChild('planEditor') editor!: ElementRef<HTMLDialogElement>;
  @ViewChild('fileInput') fileInput?: ElementRef<HTMLInputElement>;
  @ViewChild('filePanel') filePanel?: ElementRef<HTMLElement>;

  constructor() {
    effect(() => {
      this.tripId();
      this.s.user()?.id;
      this.filePlan.set(null);
      this.files.set([]);
      this.fileError.set('');
      this.selectedFile = undefined;
      this.uploadId = '';
      this.editor?.nativeElement.close();
    });
    effect(() => {
      const current = this.filePlan();
      if (current && this.s.entries().some((e) => e.id === current.id && e.deleted)) {
        this.filePlan.set(null);
        this.files.set([]);
        this.selectedFile = undefined;
      }
    });
  }
  rows() {
    return planningRows(this.s.entries(), this.tripId(), this.type, this.search);
  }
  label(type: string) {
    return this.types.find((t) => t.value === type)?.label || type;
  }
  pending(id: string) {
    return this.s.pending().some((p) => p.operation.id === id);
  }
  phone(value: string) {
    return 'tel:' + value.replace(/[^+0-9]/g, '');
  }
  open(entry?: Entry) {
    this.editing = entry;
    this.draft = entry
      ? structuredClone(entry.body)
      : { planType: 'ACTIVITY', title: '', status: 'Planned', date: today() };
    this.error.set('');
    this.editor.nativeElement.showModal();
  }
  async save() {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.s.save('plan', structuredClone(this.draft), this.tripId(), this.editing);
      this.editor.nativeElement.close();
      this.notice.set(
        'Plan saved on this device. Changes sync when connected. Use Ticket files on the saved plan to add PDF or image tickets.',
      );
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
  async remove(entry: Entry) {
    if (!confirm('Delete this plan and its ticket files for everyone in the trip?')) return;
    try {
      await this.s.remove(entry);
      this.notice.set('Plan deleted. This change will sync when connected.');
    } catch (e) {
      this.notice.set((e as Error).message);
    }
  }
  private path(plan: Entry) {
    return `/trips/${plan.tripId}/plans/${plan.id}/files`;
  }
  async showFiles(plan: Entry) {
    if (this.fileBusy()) return;
    this.filePlan.set(plan);
    this.files.set([]);
    this.selectedFile = undefined;
    this.uploadId = '';
    this.fileError.set('');
    this.fileLoaded.set(false);
    setTimeout(() =>
      this.filePanel?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
    await this.refreshFiles();
  }
  async refreshFiles() {
    const plan = this.filePlan(),
      user = this.s.user()?.id;
    if (!plan) return;
    this.fileBusy.set(true);
    this.fileError.set('');
    try {
      await this.s.sync();
      if (this.pending(plan.id))
        throw Error(
          'Sync this plan successfully before managing ticket files. Review any pending conflicts in Settings.',
        );
      const files = await this.s.request(this.path(plan));
      if (this.filePlan()?.id === plan.id && this.s.user()?.id === user) {
        this.files.set(files);
        this.fileLoaded.set(true);
      }
    } catch (e) {
      if (this.filePlan()?.id === plan.id) {
        this.fileError.set((e as Error).message);
        this.fileLoaded.set(false);
      }
    } finally {
      this.fileBusy.set(false);
    }
  }
  chooseFile(event: Event) {
    const input = event.target as HTMLInputElement;
    this.selectedFile = input.files?.[0];
    this.uploadId = crypto.randomUUID();
    this.fileError.set('');
    if (
      this.selectedFile &&
      (this.selectedFile.size === 0 ||
        this.selectedFile.size > 5 * 1024 * 1024 ||
        !/\.(pdf|png|jpe?g)$/i.test(this.selectedFile.name))
    ) {
      this.fileError.set('Choose a PDF, PNG or JPEG up to 5 MiB.');
      this.selectedFile = undefined;
      input.value = '';
    }
  }
  async upload() {
    const plan = this.filePlan(),
      file = this.selectedFile;
    if (!plan || !file || this.fileBusy()) return;
    this.fileBusy.set(true);
    this.fileError.set('');
    try {
      if (this.pending(plan.id)) throw Error('Sync this plan before uploading a file.');
      await this.s.request(
        `${this.path(plan)}/${this.uploadId}?name=${encodeURIComponent(file.name)}`,
        'POST',
        file,
      );
      this.selectedFile = undefined;
      if (this.fileInput) this.fileInput.nativeElement.value = '';
      await this.refreshFiles();
    } catch (e) {
      this.fileError.set(
        `Upload not confirmed. ${(e as Error).message} Your selected file is kept here so you can retry.`,
      );
    } finally {
      this.fileBusy.set(false);
    }
  }
  async download(file: TicketFile) {
    const plan = this.filePlan(),
      user = this.s.user()?.id;
    if (!plan || this.fileBusy()) return;
    this.fileBusy.set(true);
    this.fileError.set('');
    try {
      const blob: Blob = await this.s.request(`${this.path(plan)}/${file.id}`);
      if (this.filePlan()?.id !== plan.id || this.s.user()?.id !== user) return;
      const url = URL.createObjectURL(blob),
        link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      this.fileError.set((e as Error).message);
    } finally {
      this.fileBusy.set(false);
    }
  }
  async removeFile(file: TicketFile) {
    const plan = this.filePlan();
    if (!plan || this.fileBusy() || !confirm(`Remove ${file.name} for everyone in this trip?`))
      return;
    this.fileBusy.set(true);
    this.fileError.set('');
    try {
      await this.s.request(`${this.path(plan)}/${file.id}`, 'DELETE');
      await this.refreshFiles();
    } catch (e) {
      this.fileError.set((e as Error).message);
    } finally {
      this.fileBusy.set(false);
    }
  }
}
