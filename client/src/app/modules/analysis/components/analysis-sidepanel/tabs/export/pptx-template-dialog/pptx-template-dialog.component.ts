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
import {
  EMU_PER_POINT,
  findTextMarkers,
  makeTextMarker,
  makeTextMarkerKey,
  parseChartTag,
  PptxPreviewElement,
  PptxPreviewSlide,
  PptxSlot,
  PptxTemplate,
} from "src/app/modules/analysis/services/pptx-template";
import {
  CHART_TEXT_FIELDS,
  QUANT_COUNT_FIELD,
  TAB_TEXT_FIELDS,
  WORKSPACE_TEXT_FIELDS,
  WorkspaceChartImageExporterService,
  WorkspaceChartOption,
} from "src/app/modules/analysis/services/workspace-chart-image-exporter.service";
import { getWidgetIconUrl } from "src/app/modules/pixlisecore/components/atoms/layout-preview-box/layout-preview-box.component";
import { WIDGETS } from "src/app/modules/widget/models/widgets.model";
import { TemplatePickerGroup, TemplatePickerOption } from "./template-picker/template-picker.component";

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

type TextFieldRow = {
  marker: string;
  key: string;
  slideNumbers: number[];
};

type TextFieldValue = {
  value: string;
  problem: string;
  loading: boolean;
};

const FIELD_LABELS: Record<string, string> = {
  scanName: "Scan Name",
  sol: "Sol",
  target: "Target",
  site: "Site",
  workspaceName: "Workspace Name",
  date: "Date",
  expression: "Expression",
  expressions: "All Expressions",
  chartName: "Chart Name",
  tabName: "Tab Name",
};

type ElementView = {
  style: Record<string, string>;
  textStyle: Record<string, string>;
  paragraphs: { segments: { text: string; markerId: string }[]; style: Record<string, string> }[];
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

  readonly workspaceFieldHelp = WORKSPACE_TEXT_FIELDS.map(f => `[${f}]`).join(" ");
  readonly tabFieldHelp = TAB_TEXT_FIELDS.map(f => `[${f}]`).join(" ");
  readonly chartFieldHelp = ["expression", "expression1", "expression2", "...", "expressions", "chartName"].map(f => (f === "..." ? f : `[${f}]`)).join(" ");
  textFieldRows: TextFieldRow[] = [];
  textFieldsExpanded = false;
  textFieldProblemCount = 0;
  textFieldGroups: TemplatePickerGroup[] = [];
  chartPickerGroups: TemplatePickerGroup[] = [];
  readonly getChartPreview = (tag: string) => tag;
  private _pinnedChartOptions = new Map<string, TemplatePickerOption[]>();

  // Text marker id -> marker text, eg "0-context-image-1[expression]"
  markerAssignments = new Map<string, string>();
  fieldValues = new Map<string, TextFieldValue>();
  readonly getFieldPreview = (marker: string) => this.getFieldValue(marker)?.value || "";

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

    this.textFieldGroups = this.makeTextFieldGroups(charts);
    this._chartExporter
      .getQuantColumns()
      .then(columns => {
        if (columns.length > 0) {
          this.textFieldGroups = [this.textFieldGroups[0], this.makeQuantFieldGroup(columns), ...this.textFieldGroups.slice(1)];
        }
      })
      .catch(err => console.warn("Failed to read quantification columns for template fields", err));
    this.chartPickerGroups = this.chartGroups.map(group => ({
      id: `tab-${group.tabIndex}`,
      label: `Tab ${group.tabIndex}: ${group.tabName}`,
      searchText: group.tabName,
      options: group.charts.map(chart => ({ value: chart.tag, label: chart.name, section: "" })),
    }));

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
    return (
      (this.template?.slots || []).some(slot => this.assignments.get(slot.id) !== (slot.assignedTag || NO_CHART)) ||
      this.getChangedMarkers().size > 0
    );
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
    const previous = this.assignments.get(slot.id) || NO_CHART;
    this.assignments.set(slot.id, tag);
    this.moveLabelsWithChart(slot, previous, tag);
    if (slot.kind === "picture" && tag === NO_CHART) {
      this.convertedPictures.delete(slot.id);
    }
    this.updateChartRows();
  }

  onAssignTextField(markerId: string, marker: string): void {
    this.markerAssignments.set(markerId, marker);
    this.updateTextFieldRows();
  }

  onFieldGroupsShown(groups: TemplatePickerGroup[]): void {
    for (const option of groups.flatMap(group => group.options)) {
      const parsed = findTextMarkers(option.value)[0];
      if (parsed) {
        this.resolveFieldValue(makeTextMarkerKey(parsed.tag, parsed.field), parsed.tag, parsed.field);
      }
    }
  }

  getFieldValue(marker: string): TextFieldValue | undefined {
    const parsed = findTextMarkers(marker)[0];
    return parsed ? this.fieldValues.get(makeTextMarkerKey(parsed.tag, parsed.field)) : undefined;
  }

  getTextFieldLabel(marker: string): string {
    const value = this.getFieldValue(marker);
    if (!value || value.loading) {
      return marker;
    }
    if (value.problem) {
      return marker;
    }
    return value.value || "(empty)";
  }

  onConvertPicture(slot: PptxSlot): void {
    this.convertedPictures.add(slot.id);
  }

  getPinnedChartOptions(slot: PptxSlot): TemplatePickerOption[] {
    let options = this._pinnedChartOptions.get(slot.id);
    if (!options) {
      options = [{ value: NO_CHART, label: slot.kind === "picture" ? "Keep Image" : "Don't Replace", section: "" }];
      if (this.isMissingTag(slot)) {
        options.push({ value: slot.originalTag!, label: "(not in workspace)", section: "" });
      }
      this._pinnedChartOptions.set(slot.id, options);
    }
    return options;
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

  getSelectionIconUrl(slot: PptxSlot): string {
    const widgetType = parseChartTag(this.assignments.get(slot.id) || NO_CHART)?.widgetType;
    return widgetType && widgetType in WIDGETS ? getWidgetIconUrl(widgetType) : "";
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
      return await this.template.buildEditedTemplate(assignments, this.getChangedMarkers());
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
    this.markerAssignments.clear();
    this._pinnedChartOptions.clear();

    try {
      const template = await PptxTemplate.load(file);
      const previews = await template.getPreviewSlides();

      this._file = file;
      this.fileName = file.name;
      this.template = template;
      template.slots.forEach(slot => this.assignments.set(slot.id, slot.assignedTag || NO_CHART));
      template.textMarkers.forEach(marker => this.markerAssignments.set(marker.id, makeTextMarker(marker.tag, marker.field)));

      this._previews = previews;
      this.rebuildSlideViews();
      this.currentSlideIdx = 0;
      this.updateChartRows();
      this.updateTextFieldRows();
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

  private updateTextFieldRows(): void {
    const rows = new Map<string, TextFieldRow>();
    for (const marker of this.template?.textMarkers || []) {
      const current = this.markerAssignments.get(marker.id) || makeTextMarker(marker.tag, marker.field);
      const parsed = findTextMarkers(current)[0];
      const key = parsed ? makeTextMarkerKey(parsed.tag, parsed.field) : current;
      let row = rows.get(key);
      if (!row) {
        row = { marker: current, key, slideNumbers: [] };
        rows.set(key, row);
        if (parsed) {
          this.resolveFieldValue(key, parsed.tag, parsed.field);
        }
      }
      if (!row.slideNumbers.includes(marker.slideNumber)) {
        row.slideNumbers.push(marker.slideNumber);
      }
    }
    this.textFieldRows = Array.from(rows.values()).sort((a, b) => a.slideNumbers[0] - b.slideNumbers[0]);
    this.updateTextFieldProblemCount();
  }

  private updateTextFieldProblemCount(): void {
    this.textFieldProblemCount = this.textFieldRows.filter(row => !!this.fieldValues.get(row.key)?.problem).length;
  }

  private resolveFieldValue(key: string, tag: string | null, field: string): void {
    if (this.fieldValues.has(key)) {
      return;
    }
    const entry: TextFieldValue = { value: "", problem: "", loading: true };
    this.fieldValues.set(key, entry);
    this._chartExporter
      .resolveTextField(tag, field)
      .then(value => (entry.value = value))
      .catch(err => (entry.problem = err instanceof Error ? err.message : String(err)))
      .finally(() => {
        entry.loading = false;
        this.updateTextFieldProblemCount();
      });
  }

  private makeTextFieldGroups(charts: WorkspaceChartOption[]): TemplatePickerGroup[] {
    const option = (tag: string | null, field: string, label: string, section: string = ""): TemplatePickerOption => ({
      value: makeTextMarker(tag, field),
      label,
      section,
    });

    const groups: TemplatePickerGroup[] = [
      { id: "workspace", label: "Workspace", searchText: "workspace", options: WORKSPACE_TEXT_FIELDS.map(field => option(null, field, FIELD_LABELS[field] || field)) },
    ];

    for (const tab of this._chartExporter.getTabOptions()) {
      const options = TAB_TEXT_FIELDS.map(field => option(String(tab.tabIndex), field, FIELD_LABELS[field] || field));
      for (const chart of charts.filter(c => c.tabIndex === tab.tabIndex)) {
        if (chart.expressionCount === 1) {
          options.push(option(chart.tag, "expression", "Expression", chart.name));
        } else if (chart.expressionCount > 1) {
          for (let i = 1; i <= chart.expressionCount; i++) {
            options.push(option(chart.tag, `expression${i}`, `Expression ${i}`, chart.name));
          }
          options.push(option(chart.tag, "expressions", "All Expressions", chart.name));
        }
        options.push(option(chart.tag, "chartName", "Chart Name", chart.name));
      }
      groups.push({ id: `tab-${tab.tabIndex}`, label: `Tab ${tab.tabIndex}: ${tab.tabName}`, searchText: tab.tabName, options });
    }
    return groups;
  }

  private makeQuantFieldGroup(columns: string[]): TemplatePickerGroup {
    const option = (field: string, label: string, section: string): TemplatePickerOption => ({ value: makeTextMarker(null, field), label, section });
    const options = [option(QUANT_COUNT_FIELD, "Point Count", "")];
    for (const column of [...columns, "sum"]) {
      const section = column === "sum" ? "Sum" : column;
      options.push(option(`mean-${column}`, "Mean (wt%)", section), option(`err-${column}`, "Error (wt%)", section));
    }
    return { id: "quant", label: "Quantification", searchText: "quantification quant " + columns.join(" "), options };
  }

  private getChangedMarkers(): Map<string, string> {
    const changed = new Map<string, string>();
    for (const marker of this.template?.textMarkers || []) {
      const current = this.markerAssignments.get(marker.id);
      if (current && current.toLowerCase() !== makeTextMarker(marker.tag, marker.field).toLowerCase()) {
        changed.set(marker.id, current);
      }
    }
    return changed;
  }

  private moveLabelsWithChart(slot: PptxSlot, previous: string, tag: string): void {
    if (!this.template || previous === NO_CHART || tag === NO_CHART || previous === tag) {
      return;
    }
    const sameChartOnSlide = this.template.slots.filter(s => s.slideNumber === slot.slideNumber && s.id !== slot.id && this.assignments.get(s.id) === previous);
    if (sameChartOnSlide.length > 0) {
      return;
    }
    let moved = false;
    for (const marker of this.template.textMarkers.filter(m => m.slideNumber === slot.slideNumber)) {
      const parsed = findTextMarkers(this.markerAssignments.get(marker.id) || "")[0];
      if (parsed?.tag === previous) {
        this.markerAssignments.set(marker.id, makeTextMarker(tag, parsed.field));
        moved = true;
      }
    }
    if (moved) {
      this.updateTextFieldRows();
    }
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
        segments: p.segments,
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
