// Copyright (c) 2018-2022 California Institute of Technology (“Caltech”). U.S.
// Government sponsorship acknowledged.
// All rights reserved.
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
// * Redistributions of source code must retain the above copyright notice, this
//   list of conditions and the following disclaimer.
// * Redistributions in binary form must reproduce the above copyright notice,
//   this list of conditions and the following disclaimer in the documentation
//   and/or other materials provided with the distribution.
// * Neither the name of Caltech nor its operating division, the Jet Propulsion
//   Laboratory, nor the names of its contributors may be used to endorse or
//   promote products derived from this software without specific prior written
//   permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
// IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
// ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
// LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
// POSSIBILITY OF SUCH DAMAGE.

import { Component, ElementRef, Inject, NgZone, OnDestroy, OnInit, ViewChild } from "@angular/core";
import { MAT_DIALOG_DATA, MatDialogRef } from "@angular/material/dialog";
import { saveAs } from "file-saver";
import { PptxPreviewElement, PptxPreviewSlide, PptxSlot, PptxTemplate, EMU_PER_POINT } from "src/app/modules/analysis/services/pptx-template";
import { WorkspaceChartImageExporterService, WorkspaceChartOption } from "src/app/modules/analysis/services/workspace-chart-image-exporter.service";

export interface PptxTemplateDialogData {
  file: File;
}

export interface PptxTemplateDialogResponse {
  file: File;
}

type ChartGroup = {
  tabIndex: number;
  tabName: string;
  charts: WorkspaceChartOption[];
};

type ChartRow = WorkspaceChartOption & {
  slideNumbers: number[];
};

type ElementView = {
  style: Record<string, string>;
  textStyle: Record<string, string>;
  paragraphs: { text: string; style: Record<string, string> }[];
  imageUrl: string;
  label: string;
  slot: PptxSlot | null;
};

type SlideView = {
  number: number;
  style: Record<string, string>;
  elements: ElementView[];
  slotCount: number;
};

const MAX_PREVIEW_WIDTH_PX = 720;
export const NO_CHART = "";

@Component({
  standalone: false,
  selector: "pptx-template-dialog",
  templateUrl: "./pptx-template-dialog.component.html",
  styleUrls: ["./pptx-template-dialog.component.scss"],
})
export class PptxTemplateDialogComponent implements OnInit, OnDestroy {
  readonly NO_CHART = NO_CHART;
  previewWidth = MAX_PREVIEW_WIDTH_PX;

  loading = true;
  errorMessage = "";
  fileName = "";

  template: PptxTemplate | null = null;
  slides: SlideView[] = [];
  currentSlideIdx = 0;
  previewHeight = 405;

  chartGroups: ChartGroup[] = [];
  chartRows: ChartRow[] = [];
  chartsExpanded = false;
  placedChartCount = 0;

  assignments = new Map<string, string>();
  convertedPictures = new Set<string>();

  private _chartTags = new Set<string>();
  private _chartsByTag = new Map<string, WorkspaceChartOption>();
  private _file: File;
  private _previews: PptxPreviewSlide[] = [];
  private _resizeObserver: ResizeObserver | null = null;

  @ViewChild("previewContainer") set previewContainer(container: ElementRef<HTMLElement> | undefined) {
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    if (!container) {
      return;
    }
    this._resizeObserver = new ResizeObserver(entries => {
      const width = Math.min(MAX_PREVIEW_WIDTH_PX, Math.floor(entries[0].contentRect.width));
      if (width > 0 && width !== this.previewWidth) {
        // Deferred so the layout change doesn't happen inside the observer callback (avoids a ResizeObserver loop error)
        requestAnimationFrame(() =>
          this._zone.run(() => {
            this.previewWidth = width;
            this.rebuildSlideViews();
          })
        );
      }
    });
    this._resizeObserver.observe(container.nativeElement);
  }

  constructor(
    public dialogRef: MatDialogRef<PptxTemplateDialogComponent, PptxTemplateDialogResponse>,
    @Inject(MAT_DIALOG_DATA) public data: PptxTemplateDialogData,
    private _chartExporter: WorkspaceChartImageExporterService,
    private _zone: NgZone
  ) {
    this._file = data.file;
  }

  ngOnInit(): void {
    const charts = this._chartExporter.getChartOptions();
    this._chartTags = new Set(charts.map(chart => chart.tag));
    this._chartsByTag = new Map(charts.map(chart => [chart.tag, chart]));

    const groups = new Map<number, ChartGroup>();
    for (const chart of charts) {
      if (!groups.has(chart.tabIndex)) {
        groups.set(chart.tabIndex, { tabIndex: chart.tabIndex, tabName: chart.tabName, charts: [] });
      }
      groups.get(chart.tabIndex)!.charts.push(chart);
    }
    this.chartGroups = Array.from(groups.values());

    this.loadFile(this._file);
  }

  ngOnDestroy(): void {
    this._resizeObserver?.disconnect();
    this.template?.dispose();
  }

  get currentSlide(): SlideView | null {
    return this.slides[this.currentSlideIdx] || null;
  }

  get totalChartCount(): number {
    return this.chartRows.length;
  }

  get hasChanges(): boolean {
    return (this.template?.slots || []).some(slot => this.assignments.get(slot.id) !== (slot.assignedTag || NO_CHART));
  }

  onChooseFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      this.loadFile(file);
    }
  }

  onSelectSlide(idx: number): void {
    if (idx >= 0 && idx < this.slides.length) {
      this.currentSlideIdx = idx;
    }
  }

  onAssign(slot: PptxSlot, tag: string): void {
    this.assignments.set(slot.id, tag);
    if (slot.kind === "picture" && tag === NO_CHART) {
      this.convertedPictures.delete(slot.id);
    }
    this.updateChartRows();
  }

  onConvertPicture(slot: PptxSlot): void {
    this.convertedPictures.add(slot.id);
  }

  isMissingTag(slot: PptxSlot): boolean {
    return slot.kind === "tag" && !!slot.originalTag && !this._chartTags.has(slot.originalTag);
  }

  getSelectionLabel(slot: PptxSlot): string {
    const tag = this.assignments.get(slot.id) || NO_CHART;
    if (tag === NO_CHART) {
      return slot.kind === "picture" ? "Keep Image" : "Don't Replace";
    }
    const chart = this._chartsByTag.get(tag);
    return chart ? chart.name : `${tag} (not in workspace)`;
  }

  isUnmatchedSelection(slot: PptxSlot): boolean {
    const tag = this.assignments.get(slot.id) || NO_CHART;
    return tag !== NO_CHART && !this._chartTags.has(tag);
  }

  async onDownloadTemplate(): Promise<void> {
    const blob = await this.buildEditedTemplate();
    if (blob) {
      saveAs(blob, this.fileName);
    }
  }

  async onConfirm(): Promise<void> {
    if (!this.hasChanges) {
      this.dialogRef.close({ file: this._file });
      return;
    }

    const blob = await this.buildEditedTemplate();
    if (blob) {
      this.dialogRef.close({ file: new File([blob], this.fileName, { type: blob.type }) });
    }
  }

  onCancel(): void {
    this.dialogRef.close();
  }

  private async buildEditedTemplate(): Promise<Blob | null> {
    if (!this.template) {
      return null;
    }
    try {
      const assignments = new Map<string, string | null>();
      this.assignments.forEach((tag, slotId) => assignments.set(slotId, tag === NO_CHART ? null : tag));
      return await this.template.buildEditedTemplate(assignments);
    } catch (err) {
      this.errorMessage = `Failed to save template: ${err instanceof Error ? err.message : err}`;
      return null;
    }
  }

  private async loadFile(file: File): Promise<void> {
    this.loading = true;
    this.errorMessage = "";
    this.template?.dispose();
    this.template = null;
    this.slides = [];
    this.assignments.clear();
    this.convertedPictures.clear();

    try {
      const template = await PptxTemplate.load(file);
      const previews = await template.getPreviewSlides();

      this._file = file;
      this.fileName = file.name;
      this.template = template;
      template.slots.forEach(slot => this.assignments.set(slot.id, slot.assignedTag || NO_CHART));

      this._previews = previews;
      this.rebuildSlideViews();
      this.currentSlideIdx = 0;
      this.updateChartRows();
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      this.loading = false;
    }
  }

  private rebuildSlideViews(): void {
    if (!this.template) {
      return;
    }
    const scale = this.previewWidth / this.template.slideSize.width;
    this.previewHeight = Math.round(this.template.slideSize.height * scale);
    this.slides = this._previews.map(preview => this.makeSlideView(preview, this.template!.slots, scale));
  }

  private updateChartRows(): void {
    const slideNumbersByTag = new Map<string, Set<number>>();
    for (const slot of this.template?.slots || []) {
      const tag = this.assignments.get(slot.id);
      if (tag) {
        if (!slideNumbersByTag.has(tag)) {
          slideNumbersByTag.set(tag, new Set());
        }
        slideNumbersByTag.get(tag)!.add(slot.slideNumber);
      }
    }

    this.chartRows = this.chartGroups.flatMap(group =>
      group.charts.map(chart => ({ ...chart, slideNumbers: Array.from(slideNumbersByTag.get(chart.tag) || []).sort((a, b) => a - b) }))
    );
    this.placedChartCount = this.chartRows.filter(row => row.slideNumbers.length > 0).length;
  }

  private makeSlideView(preview: PptxPreviewSlide, slots: PptxSlot[], scale: number): SlideView {
    const style: Record<string, string> = {
      width: `${this.previewWidth}px`,
      height: `${this.previewHeight}px`,
      "background-color": preview.background,
    };
    if (preview.backgroundImageUrl) {
      style["background-image"] = `url(${preview.backgroundImageUrl})`;
      style["background-size"] = "cover";
    }

    const elements = preview.elements.map(element => this.makeElementView(element, slots, scale));
    return { number: preview.number, style, elements, slotCount: elements.filter(el => !!el.slot).length };
  }

  private makeElementView(element: PptxPreviewElement, slots: PptxSlot[], scale: number): ElementView {
    const px = (emu: number) => `${emu * scale}px`;
    const style: Record<string, string> = {
      left: px(element.x),
      top: px(element.y),
      width: px(element.width),
      height: px(element.height),
    };
    if (element.fill) {
      style["background-color"] = element.fill;
    }
    if (element.border) {
      style["border"] = element.border;
    }

    const justify = { top: "flex-start", middle: "center", bottom: "flex-end" }[element.verticalAlign];
    const textStyle: Record<string, string> = {
      "justify-content": justify,
      padding: `${px(element.padding.top)} ${px(element.padding.right)} ${px(element.padding.bottom)} ${px(element.padding.left)}`,
    };

    return {
      style,
      textStyle,
      paragraphs: element.paragraphs.map(p => ({
        text: p.text,
        style: {
          "font-size": `${Math.max(1, p.sizePt * EMU_PER_POINT * scale)}px`,
          color: p.color,
          "font-weight": p.bold ? "bold" : "normal",
          "font-style": p.italic ? "italic" : "normal",
          "text-align": p.align,
          "font-family": `"${p.fontFamily}", Roboto, sans-serif`,
        },
      })),
      imageUrl: element.imageUrl,
      label: element.label,
      slot: slots.find(slot => slot.id === element.slotId) || null,
    };
  }
}
