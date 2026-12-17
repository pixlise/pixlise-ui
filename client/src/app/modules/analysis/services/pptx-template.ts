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

import JSZip from "jszip";

const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const NS_CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const REL_TYPE_IMAGE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const REL_TYPE_SLIDE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide";
const REL_TYPE_LAYOUT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout";
const REL_TYPE_MASTER = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster";
const REL_TYPE_THEME = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme";
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PPTX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export const NO_REPLACE_MARKER = "pixlise:no-replace";

const TAG_REGEX = /^(\d+)-([a-z0-9]+(?:-[a-z0-9]+)*)-(\d+)$/i;
const TEXT_MARKER_SOURCE = String.raw`(?:(?<![\w-])(\d+(?:-[a-z0-9]+(?:-[a-z0-9]+)*-\d+)?))?\[([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\]`;
const SLIDE_PATH_REGEX = /^ppt\/slides\/slide(\d+)\.xml$/;

export const EMU_PER_PIXEL = 9525; // 96 DPI
export const EMU_PER_POINT = 12700;
const DEFAULT_SLIDE_SIZE = { width: 12192000, height: 6858000 };

export type PptxChartTag = {
  tag: string;
  tabIndex: number;
  widgetType: string;
  count: number;
};

export type PptxPlaceholder = PptxChartTag & {
  slotId: string;
  slideNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PptxTextMarker = {
  id: string;
  key: string;
  tag: string | null;
  field: string;
  slideNumber: number;
};

export type PptxChartImage = {
  png: Blob;
  width: number;
  height: number;
};

export type PptxSlot = {
  id: string;
  slideNumber: number;
  kind: "tag" | "picture";
  originalTag: string | null;
  assignedTag: string | null;
};

export type PptxPreviewParagraph = {
  text: string;
  sizePt: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right" | "justify";
  fontFamily: string;
  segments: { text: string; markerId: string }[];
};

// Everything in EMU, absolute slide coordinates
export type PptxPreviewElement = {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  border: string;
  imageUrl: string;
  imageMissing: boolean;
  label: string;
  paragraphs: PptxPreviewParagraph[];
  verticalAlign: "top" | "middle" | "bottom";
  padding: { top: number; right: number; bottom: number; left: number };
  slotId: string;
};

export type PptxPreviewSlide = {
  number: number;
  background: string;
  backgroundImageUrl: string;
  elements: PptxPreviewElement[];
};

type Bounds = { x: number; y: number; width: number; height: number };
type Transform = (bounds: Bounds) => Bounds;

type SlideTheme = {
  colors: Map<string, string>;
  clrMap: Map<string, string>;
  majorFont: string;
  minorFont: string;
};

type ParsedSlide = {
  path: string;
  number: number;
  doc: Document;
  relsPath: string;
  rels: Document;
  slotElements: Map<string, Element>;
  paragraphIndex: Map<Element, number>;
};

type MarkerLocation = { tag: string | null; field: string; paragraph: number; occurrence: number };

export function parseChartTag(text: string): PptxChartTag | null {
  const tag = text.replace(/\s+/g, "");
  const match = TAG_REGEX.exec(tag);
  if (!match) {
    return null;
  }
  return {
    tag: tag.toLowerCase(),
    tabIndex: parseInt(match[1], 10),
    widgetType: match[2].toLowerCase(),
    count: parseInt(match[3], 10),
  };
}

export function makeTextMarkerKey(tag: string | null | undefined, field: string): string {
  return `${(tag || "").toLowerCase()}[${field.toLowerCase()}]`;
}

export function findTextMarkers(text: string): { tag: string | null; field: string }[] {
  return Array.from(text.matchAll(new RegExp(TEXT_MARKER_SOURCE, "gi"))).map(match => ({ tag: match[1]?.toLowerCase() || null, field: match[2] }));
}

export function makeTextMarker(tag: string | null | undefined, field: string): string {
  return `${tag || ""}[${field}]`;
}

function makeMarkerId(slidePath: string, paragraph: number, occurrence: number): string {
  return `${slidePath}#p${paragraph}-${occurrence}`;
}

export async function getPNGSize(png: Blob): Promise<{ width: number; height: number }> {
  const header = new DataView(await png.slice(0, 24).arrayBuffer());
  return { width: header.getUint32(16), height: header.getUint32(20) };
}

export class PptxTemplate {
  private _slides: ParsedSlide[] = [];
  private _slots: PptxSlot[] = [];
  private _placeholders: PptxPlaceholder[] = [];
  private _textMarkers: PptxTextMarker[] = [];
  private _objectUrls: string[] = [];
  private _xmlCache = new Map<string, Document | null>();

  slideSize = DEFAULT_SLIDE_SIZE;

  private constructor(
    private _zip: JSZip,
    private _original: ArrayBuffer
  ) {}

  static async load(data: Blob | ArrayBuffer): Promise<PptxTemplate> {
    const original = data instanceof ArrayBuffer ? data : await data.arrayBuffer();

    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(original);
    } catch (err) {
      throw new Error("Template is not a valid .pptx file");
    }

    if (!zip.file("ppt/presentation.xml")) {
      throw new Error("Template is not a valid .pptx file (no presentation found)");
    }

    const template = new PptxTemplate(zip, original);
    await template.parseSlides();
    return template;
  }

  get slideCount(): number {
    return this._slides.length;
  }

  get placeholders(): PptxPlaceholder[] {
    return this._placeholders;
  }

  get slots(): PptxSlot[] {
    return this._slots;
  }

  get textMarkers(): PptxTextMarker[] {
    return this._textMarkers;
  }

  dispose(): void {
    this._objectUrls.forEach(url => URL.revokeObjectURL(url));
    this._objectUrls = [];
  }

  async fill(images: Map<string, PptxChartImage>, textValues: Map<string, string> = new Map()): Promise<Blob> {
    let mediaCounter = 0;
    let usedPng = false;

    for (const slide of this._slides) {
      let changed = replaceTextMarkers(slide.doc, marker => textValues.get(makeTextMarkerKey(marker.tag, marker.field)) ?? null);

      for (const placeholder of this._placeholders.filter(p => p.slideNumber === slide.number)) {
        const image = images.get(placeholder.tag);
        const element = slide.slotElements.get(placeholder.slotId);
        if (!image || !element) {
          continue;
        }

        let mediaPath = "";
        do {
          mediaCounter++;
          mediaPath = `ppt/media/pixlise-chart-${mediaCounter}.png`;
        } while (this._zip.file(mediaPath));
        this._zip.file(mediaPath, image.png);

        const relId = addRelationship(slide.rels, REL_TYPE_IMAGE, `../media/pixlise-chart-${mediaCounter}.png`);
        const fitted = fitWithin(placeholder, image.width, image.height);
        const pic = createPicture(slide.doc, getShapeId(element), placeholder.tag, relId, fitted);
        element.parentNode?.replaceChild(pic, element);
        changed = true;
        usedPng = true;
      }

      if (changed) {
        this._zip.file(slide.path, serializeXML(slide.doc));
        this._zip.file(slide.relsPath, serializeXML(slide.rels));
      }
    }

    if (usedPng) {
      await this.ensurePNGContentType();
    }

    return this.generate();
  }

  async buildEditedTemplate(assignments: Map<string, string | null>, markerAssignments: Map<string, string> = new Map()): Promise<Blob> {
    const copy = await PptxTemplate.load(this._original);

    for (const slide of copy._slides) {
      let changed = replaceTextMarkers(
        slide.doc,
        marker => markerAssignments.get(makeMarkerId(slide.path, marker.paragraph, marker.occurrence)) ?? null
      );

      for (const [slotId, element] of slide.slotElements) {
        if (!assignments.has(slotId)) {
          continue;
        }
        const slot = copy._slots.find(s => s.id === slotId);
        const assigned = assignments.get(slotId) ?? null;
        if (!slot || slot.assignedTag === assigned) {
          continue;
        }

        if (slot.kind === "tag") {
          setTagShape(element, assigned ?? slot.originalTag ?? "", assigned === null);
          changed = true;
        } else if (assigned) {
          const bounds = getShapeBounds(element);
          if (bounds) {
            element.parentNode?.replaceChild(createTagTextBox(slide.doc, getShapeId(element), assigned, bounds), element);
            changed = true;
          }
        }
      }

      if (changed) {
        copy._zip.file(slide.path, serializeXML(slide.doc));
      }
    }

    return copy.generate();
  }

  async getPreviewSlides(): Promise<PptxPreviewSlide[]> {
    const slides: PptxPreviewSlide[] = [];
    for (const slide of this._slides) {
      slides.push(await this.buildPreviewSlide(slide));
    }
    return slides;
  }

  private generate(): Promise<Blob> {
    return this._zip.generateAsync({ type: "blob", mimeType: PPTX_MIME_TYPE, compression: "DEFLATE" });
  }

  private async parseSlides(): Promise<void> {
    const presentation = await this.readXML("ppt/presentation.xml");
    const sldSz = presentation?.getElementsByTagNameNS(NS_P, "sldSz")[0];
    if (sldSz) {
      const width = parseInt(sldSz.getAttribute("cx") || "", 10);
      const height = parseInt(sldSz.getAttribute("cy") || "", 10);
      if (width > 0 && height > 0) {
        this.slideSize = { width, height };
      }
    }

    const slidePaths = await this.getSlidePathsInOrder(presentation);

    for (let i = 0; i < slidePaths.length; i++) {
      const path = slidePaths[i];
      const doc = await this.readXML(path);
      if (!doc) {
        continue;
      }

      const relsPath = relsPathFor(path);
      const rels = (await this.readXML(relsPath)) || createEmptyRels();
      const slide: ParsedSlide = { path, number: i + 1, doc, relsPath, rels, slotElements: new Map(), paragraphIndex: new Map() };

      for (const element of Array.from(doc.getElementsByTagNameNS(NS_P, "sp"))) {
        const tag = parseChartTag(getShapeText(element));
        if (!tag) {
          continue;
        }

        const bounds = getShapeBounds(element) || (await this.getInheritedBounds(element, path, rels));
        if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
          continue;
        }

        const id = makeSlotId(path, element);
        const noReplace = getShapeDescription(element) === NO_REPLACE_MARKER;
        slide.slotElements.set(id, element);
        this._slots.push({ id, slideNumber: slide.number, kind: "tag", originalTag: tag.tag, assignedTag: noReplace ? null : tag.tag });
        if (!noReplace) {
          this._placeholders.push({ ...tag, slotId: id, slideNumber: slide.number, ...bounds });
        }
      }

      Array.from(doc.getElementsByTagNameNS(NS_A, "p")).forEach((p, paragraph) => {
        slide.paragraphIndex.set(p, paragraph);
        findTextMarkers(getParagraphText(p)).forEach((marker, occurrence) => {
          this._textMarkers.push({
            ...marker,
            id: makeMarkerId(path, paragraph, occurrence),
            key: makeTextMarkerKey(marker.tag, marker.field),
            slideNumber: slide.number,
          });
        });
      });

      for (const element of Array.from(doc.getElementsByTagNameNS(NS_P, "pic"))) {
        if (!getShapeBounds(element)) {
          continue;
        }
        const id = makeSlotId(path, element);
        slide.slotElements.set(id, element);
        this._slots.push({ id, slideNumber: slide.number, kind: "picture", originalTag: null, assignedTag: null });
      }

      this._slides.push(slide);
    }
  }

  private async getSlidePathsInOrder(presentation: Document | null): Promise<string[]> {
    const rels = await this.readXML("ppt/_rels/presentation.xml.rels");
    const ordered: string[] = [];

    if (presentation && rels) {
      for (const sldId of Array.from(presentation.getElementsByTagNameNS(NS_P, "sldId"))) {
        const relId = sldId.getAttributeNS(NS_R, "id");
        const rel = Array.from(rels.getElementsByTagNameNS(NS_PKG_RELS, "Relationship")).find(
          r => r.getAttribute("Id") === relId && r.getAttribute("Type") === REL_TYPE_SLIDE
        );
        const target = rel?.getAttribute("Target");
        const path = target ? resolveTarget(target, "ppt/presentation.xml") : "";
        if (path && this._zip.file(path)) {
          ordered.push(path);
        }
      }
    }

    if (ordered.length > 0) {
      return ordered;
    }

    return Object.keys(this._zip.files)
      .filter(path => SLIDE_PATH_REGEX.test(path))
      .sort((a, b) => parseInt(SLIDE_PATH_REGEX.exec(a)![1], 10) - parseInt(SLIDE_PATH_REGEX.exec(b)![1], 10));
  }

  private async getInheritedBounds(shape: Element, slidePath: string, slideRels: Document): Promise<Bounds | null> {
    for (const inherited of await this.getInheritedPlaceholders(shape, slidePath, slideRels)) {
      const bounds = getShapeBounds(inherited);
      if (bounds) {
        return bounds;
      }
    }
    return null;
  }

  private async getInheritedPlaceholders(shape: Element, slidePath: string, slideRels: Document): Promise<Element[]> {
    const ph = getPlaceholderInfo(shape);
    if (!ph) {
      return [];
    }

    const result: Element[] = [];
    const { layoutPath, layout, master } = await this.getLayoutAndMaster(slidePath, slideRels);

    const layoutShape = layout ? findPlaceholder(layout, ph.idx, ph.type) : null;
    if (layoutShape) {
      result.push(layoutShape);
    }

    if (layoutPath && master) {
      const masterShape = findPlaceholder(master, null, ph.type);
      if (masterShape) {
        result.push(masterShape);
      }
    }
    return result;
  }

  private async getLayoutAndMaster(
    slidePath: string,
    slideRels: Document
  ): Promise<{ layoutPath: string | null; layout: Document | null; masterPath: string | null; master: Document | null }> {
    const layoutPath = getRelTarget(slideRels, REL_TYPE_LAYOUT, slidePath);
    const layout = layoutPath ? await this.readXML(layoutPath) : null;
    const layoutRels = layoutPath ? await this.readXML(relsPathFor(layoutPath)) : null;
    const masterPath = layoutRels && layoutPath ? getRelTarget(layoutRels, REL_TYPE_MASTER, layoutPath) : null;
    const master = masterPath ? await this.readXML(masterPath) : null;
    return { layoutPath, layout, masterPath, master };
  }

  private async getTheme(masterPath: string | null, master: Document | null): Promise<SlideTheme> {
    const theme: SlideTheme = { colors: new Map(), clrMap: new Map(), majorFont: "", minorFont: "" };
    if (!masterPath || !master) {
      return theme;
    }

    const clrMap = master.getElementsByTagNameNS(NS_P, "clrMap")[0];
    Array.from(clrMap?.attributes || []).forEach(attr => theme.clrMap.set(attr.name, attr.value));

    const masterRels = await this.readXML(relsPathFor(masterPath));
    const themePath = masterRels ? getRelTarget(masterRels, REL_TYPE_THEME, masterPath) : null;
    const themeDoc = themePath ? await this.readXML(themePath) : null;
    if (!themeDoc) {
      return theme;
    }

    const scheme = themeDoc.getElementsByTagNameNS(NS_A, "clrScheme")[0];
    for (const entry of Array.from(scheme?.children || [])) {
      const colorElem = entry.firstElementChild;
      const hex = colorElem?.getAttribute("lastClr") || colorElem?.getAttribute("val") || "";
      if (/^[0-9a-f]{6}$/i.test(hex)) {
        theme.colors.set(entry.localName, "#" + hex);
      }
    }

    const fontOf = (name: string) => themeDoc.getElementsByTagNameNS(NS_A, name)[0]?.getElementsByTagNameNS(NS_A, "latin")[0]?.getAttribute("typeface") || "";
    theme.majorFont = fontOf("majorFont");
    theme.minorFont = fontOf("minorFont");
    return theme;
  }

  private async buildPreviewSlide(slide: ParsedSlide): Promise<PptxPreviewSlide> {
    const { layoutPath, layout, masterPath, master } = await this.getLayoutAndMaster(slide.path, slide.rels);
    const theme = await this.getTheme(masterPath, master);
    const preview: PptxPreviewSlide = { number: slide.number, background: "#ffffff", backgroundImageUrl: "", elements: [] };

    const sources: { doc: Document; path: string }[] = [{ doc: slide.doc, path: slide.path }];
    if (layout && layoutPath) {
      sources.push({ doc: layout, path: layoutPath });
    }
    if (master && masterPath) {
      sources.push({ doc: master, path: masterPath });
    }
    for (const source of sources) {
      const bg = source.doc.getElementsByTagNameNS(NS_P, "bg")[0];
      if (!bg) {
        continue;
      }
      const fill = await this.resolveFill(childNS(bg, NS_P, "bgPr") || bg, theme, source.path, true);
      if (fill) {
        preview.background = fill.color || preview.background;
        preview.backgroundImageUrl = fill.imageUrl;
        break;
      }
    }

    const showMasterShapes = slide.doc.documentElement.getAttribute("showMasterSp") !== "0" && layout?.documentElement.getAttribute("showMasterSp") !== "0";
    if (master && masterPath && showMasterShapes) {
      await this.addPreviewElements(master, masterPath, theme, preview, null, true);
    }
    if (layout && layoutPath && slide.doc.documentElement.getAttribute("showMasterSp") !== "0") {
      await this.addPreviewElements(layout, layoutPath, theme, preview, null, true);
    }
    await this.addPreviewElements(slide.doc, slide.path, theme, preview, slide, false);
    return preview;
  }

  private async addPreviewElements(
    doc: Document,
    partPath: string,
    theme: SlideTheme,
    preview: PptxPreviewSlide,
    slide: ParsedSlide | null,
    skipPlaceholders: boolean
  ): Promise<void> {
    const spTree = doc.getElementsByTagNameNS(NS_P, "spTree")[0];
    if (spTree) {
      await this.addPreviewChildren(spTree, bounds => bounds, partPath, theme, preview, slide, skipPlaceholders);
    }
  }

  private async addPreviewChildren(
    container: Element,
    transform: Transform,
    partPath: string,
    theme: SlideTheme,
    preview: PptxPreviewSlide,
    slide: ParsedSlide | null,
    skipPlaceholders: boolean
  ): Promise<void> {
    for (const child of Array.from(container.children)) {
      if (child.namespaceURI !== NS_P) {
        continue;
      }
      const nvProps = child.firstElementChild?.firstElementChild;
      if (nvProps?.getAttribute("hidden") === "1") {
        continue;
      }

      if (child.localName === "grpSp") {
        await this.addPreviewChildren(child, composeGroupTransform(child, transform), partPath, theme, preview, slide, skipPlaceholders);
      } else if (child.localName === "sp") {
        if (skipPlaceholders && getPlaceholderInfo(child)) {
          continue;
        }
        const element = await this.buildShapePreview(child, transform, partPath, theme, slide);
        if (element) {
          preview.elements.push(element);
        }
      } else if (child.localName === "pic") {
        const element = await this.buildPicturePreview(child, transform, partPath, slide);
        if (element) {
          preview.elements.push(element);
        }
      } else if (child.localName === "graphicFrame") {
        const bounds = getFrameBounds(child);
        const table = child.getElementsByTagNameNS(NS_A, "tbl")[0];
        if (bounds && table) {
          preview.elements.push(...(await this.buildTablePreview(table, bounds, transform, partPath, theme, slide)));
        } else if (bounds) {
          preview.elements.push({ ...emptyElement(), ...transform(bounds), fill: "rgba(128, 128, 128, 0.25)", label: "Chart" });
        }
      }
    }
  }

  private async buildShapePreview(shape: Element, transform: Transform, partPath: string, theme: SlideTheme, slide: ParsedSlide | null): Promise<PptxPreviewElement | null> {
    const inherited = slide ? await this.getInheritedPlaceholders(shape, slide.path, slide.rels) : [];
    const bounds = getShapeBounds(shape) || inherited.map(getShapeBounds).find(b => !!b) || null;
    if (!bounds) {
      return null;
    }

    const slotId = slide ? findSlotId(slide, shape) : "";
    const element: PptxPreviewElement = { ...emptyElement(), ...transform(bounds), slotId };

    const spPr = childNS(shape, NS_P, "spPr");
    const style = childNS(shape, NS_P, "style");
    const fill = (await this.resolveFill(spPr, theme, partPath, false)) || resolveStyleRef(style, "fillRef", theme);
    if (fill) {
      element.fill = fill.color;
      element.imageUrl = fill.imageUrl;
    }

    const ln = childNS(spPr, NS_A, "ln");
    if (ln && !childNS(ln, NS_A, "noFill")) {
      const lineColor = resolveColor(childNS(ln, NS_A, "solidFill"), theme);
      if (lineColor) {
        const widthPx = Math.max(1, Math.round(parseInt(ln.getAttribute("w") || "12700", 10) / EMU_PER_PIXEL));
        element.border = `${widthPx}px solid ${lineColor}`;
      }
    }

    if (!slotId) {
      this.addPreviewText(shape, inherited, element, theme, slide);
    }

    const isEmpty = !element.fill && !element.imageUrl && !element.border && element.paragraphs.length === 0 && !slotId;
    return isEmpty ? null : element;
  }

  private async buildTablePreview(
    table: Element,
    bounds: Bounds,
    transform: Transform,
    partPath: string,
    theme: SlideTheme,
    slide: ParsedSlide | null
  ): Promise<PptxPreviewElement[]> {
    const grid = childNS(table, NS_A, "tblGrid");
    const colWidths = Array.from(grid?.children || []).map(col => parseInt(col.getAttribute("w") || "0", 10));
    const rows = Array.from(table.children).filter(row => row.namespaceURI === NS_A && row.localName === "tr");
    const rowHeights = rows.map(row => parseInt(row.getAttribute("h") || "0", 10));
    const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
    const defaults = { sizePt: 18, color: theme.colors.get(theme.clrMap.get("tx1") || "dk1") || "#000000", bold: "0", align: "l" };

    const elements: PptxPreviewElement[] = [];
    for (let r = 0; r < rows.length; r++) {
      const cells = Array.from(rows[r].children).filter(cell => cell.namespaceURI === NS_A && cell.localName === "tc");
      for (let c = 0; c < cells.length && c < colWidths.length; c++) {
        const cell = cells[c];
        if (cell.getAttribute("hMerge") === "1" || cell.getAttribute("vMerge") === "1") {
          continue;
        }
        const colSpan = parseInt(cell.getAttribute("gridSpan") || "1", 10);
        const rowSpan = parseInt(cell.getAttribute("rowSpan") || "1", 10);
        const cellBounds = {
          x: bounds.x + sum(colWidths.slice(0, c)),
          y: bounds.y + sum(rowHeights.slice(0, r)),
          width: sum(colWidths.slice(c, c + colSpan)),
          height: sum(rowHeights.slice(r, r + rowSpan)),
        };
        const element: PptxPreviewElement = { ...emptyElement(), ...transform(cellBounds) };

        const tcPr = childNS(cell, NS_A, "tcPr");
        const fill = await this.resolveFill(tcPr, theme, partPath, false);
        if (fill) {
          element.fill = fill.color;
          element.imageUrl = fill.imageUrl;
        }
        const anchor = tcPr?.getAttribute("anchor") || "t";
        element.verticalAlign = anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top";
        const margin = (name: string, fallback: number) => parseInt(tcPr?.getAttribute(name) || String(fallback), 10);
        element.padding = { left: margin("marL", 91440), right: margin("marR", 91440), top: margin("marT", 45720), bottom: margin("marB", 45720) };

        const txBody = childNS(cell, NS_A, "txBody");
        if (txBody) {
          this.addPreviewParagraphs(txBody, element, defaults, null, theme.minorFont, theme, slide);
        }
        if (element.fill || element.imageUrl || element.paragraphs.length > 0) {
          elements.push(element);
        }
      }
    }
    return elements;
  }

  private addPreviewText(shape: Element, inherited: Element[], element: PptxPreviewElement, theme: SlideTheme, slide: ParsedSlide | null): void {
    const txBody = childNS(shape, NS_P, "txBody");
    if (!txBody) {
      return;
    }

    const bodyPrs = [childNS(txBody, NS_A, "bodyPr"), ...inherited.map(el => childNS(childNS(el, NS_P, "txBody"), NS_A, "bodyPr"))];
    const anchor = bodyPrs.map(b => b?.getAttribute("anchor")).find(a => !!a) || "t";
    element.verticalAlign = anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top";

    const inset = (name: string, fallback: number) => {
      const value = bodyPrs.map(b => b?.getAttribute(name)).find(v => v !== null && v !== undefined);
      return value ? parseInt(value, 10) : fallback;
    };
    element.padding = { left: inset("lIns", 91440), right: inset("rIns", 91440), top: inset("tIns", 45720), bottom: inset("bIns", 45720) };

    const ph = getPlaceholderInfo(shape);
    const isTitle = ph?.type === "title" || ph?.type === "ctrTitle";
    const defaults = this.getTextDefaults(shape, inherited, theme, slide, ph?.type || null);
    const fontColor = resolveColor(childNS(childNS(shape, NS_P, "style"), NS_A, "fontRef"), theme);
    this.addPreviewParagraphs(txBody, element, defaults, fontColor, isTitle ? theme.majorFont : theme.minorFont, theme, slide);
  }

  private addPreviewParagraphs(
    txBody: Element,
    element: PptxPreviewElement,
    defaults: { sizePt: number; color: string; bold: string; align: string },
    fontColor: string | null,
    font: string,
    theme: SlideTheme,
    slide: ParsedSlide | null
  ): void {
    for (const p of Array.from(txBody.getElementsByTagNameNS(NS_A, "p"))) {
      let text = "";
      let runProps: Element | null = null;
      for (const run of Array.from(p.children)) {
        if (run.localName === "r" || run.localName === "fld") {
          text += childNS(run, NS_A, "t")?.textContent || "";
          runProps = runProps || childNS(run, NS_A, "rPr");
        } else if (run.localName === "br") {
          text += "\n";
        }
      }
      if (!text) {
        continue;
      }

      const props = runProps || childNS(p, NS_A, "endParaRPr");
      const sz = props?.getAttribute("sz");
      const algn = childNS(p, NS_A, "pPr")?.getAttribute("algn") || defaults.align;
      element.paragraphs.push({
        text,
        sizePt: sz ? parseInt(sz, 10) / 100 : defaults.sizePt,
        color: resolveColor(childNS(props, NS_A, "solidFill"), theme) || fontColor || defaults.color,
        bold: (props?.getAttribute("b") || defaults.bold) === "1",
        italic: props?.getAttribute("i") === "1",
        align: algn === "ctr" ? "center" : algn === "r" ? "right" : algn === "just" ? "justify" : "left",
        fontFamily: font || "sans-serif",
        segments: splitMarkerSegments(text, slide && p.ownerDocument === slide.doc ? slide.path : "", slide?.paragraphIndex.get(p)),
      });
    }
  }

  private getTextDefaults(
    shape: Element,
    inherited: Element[],
    theme: SlideTheme,
    slide: ParsedSlide | null,
    phType: string | null
  ): { sizePt: number; color: string; bold: string; align: string } {
    const defaults = { sizePt: 18, color: theme.colors.get(theme.clrMap.get("tx1") || "dk1") || "#000000", bold: "0", align: "l" };

    const lvl1Sources: (Element | null)[] = [shape, ...inherited].map(el =>
      childNS(childNS(childNS(el, NS_P, "txBody"), NS_A, "lstStyle"), NS_A, "lvl1pPr")
    );

    const master = slide ? this._xmlCache.get(this.getCachedMasterPath(slide) || "") : null;
    const txStyles = master?.getElementsByTagNameNS(NS_P, "txStyles")[0];
    if (txStyles) {
      const styleName = phType === "title" || phType === "ctrTitle" ? "titleStyle" : phType ? "bodyStyle" : "otherStyle";
      lvl1Sources.push(childNS(childNS(txStyles, NS_P, styleName), NS_A, "lvl1pPr"));
    }

    for (const lvl1 of lvl1Sources.reverse()) {
      const defRPr = childNS(lvl1, NS_A, "defRPr");
      const sz = defRPr?.getAttribute("sz");
      if (sz) {
        defaults.sizePt = parseInt(sz, 10) / 100;
      }
      const color = resolveColor(childNS(defRPr, NS_A, "solidFill"), theme);
      if (color) {
        defaults.color = color;
      }
      defaults.bold = defRPr?.getAttribute("b") || defaults.bold;
      defaults.align = lvl1?.getAttribute("algn") || defaults.align;
    }
    return defaults;
  }

  private getCachedMasterPath(slide: ParsedSlide): string | null {
    const layoutPath = getRelTarget(slide.rels, REL_TYPE_LAYOUT, slide.path);
    const layoutRels = layoutPath ? this._xmlCache.get(relsPathFor(layoutPath)) : null;
    return layoutRels && layoutPath ? getRelTarget(layoutRels, REL_TYPE_MASTER, layoutPath) : null;
  }

  private async buildPicturePreview(pic: Element, transform: Transform, partPath: string, slide: ParsedSlide | null): Promise<PptxPreviewElement | null> {
    const bounds = getShapeBounds(pic);
    if (!bounds) {
      return null;
    }

    const blip = childNS(childNS(pic, NS_P, "blipFill"), NS_A, "blip");
    const image = await this.getImageUrl(blip?.getAttributeNS(NS_R, "embed") || "", partPath);
    return {
      ...emptyElement(),
      ...transform(bounds),
      imageUrl: image.url,
      imageMissing: !image.url,
      label: image.url ? "" : "Image",
      slotId: slide ? findSlotId(slide, pic) : "",
    };
  }

  private async resolveFill(container: Element | null, theme: SlideTheme, partPath: string, isBackground: boolean): Promise<{ color: string; imageUrl: string } | null> {
    if (!container) {
      return null;
    }

    for (const child of Array.from(container.children)) {
      if (child.namespaceURI !== NS_A && !(isBackground && child.localName === "bgRef")) {
        continue;
      }
      switch (child.localName) {
        case "noFill":
          return { color: "transparent", imageUrl: "" };
        case "solidFill":
          return { color: resolveColor(child, theme) || "", imageUrl: "" };
        case "gradFill": {
          const stop = child.getElementsByTagNameNS(NS_A, "gs")[0];
          return { color: resolveColor(stop, theme) || "", imageUrl: "" };
        }
        case "blipFill": {
          const blip = childNS(child, NS_A, "blip");
          const image = await this.getImageUrl(blip?.getAttributeNS(NS_R, "embed") || "", partPath);
          return { color: "", imageUrl: image.url };
        }
        case "bgRef":
          return { color: resolveColor(child, theme) || "", imageUrl: "" };
      }
    }
    return null;
  }

  private async getImageUrl(relId: string, partPath: string): Promise<{ url: string }> {
    if (!relId) {
      return { url: "" };
    }
    const rels = await this.readXML(relsPathFor(partPath));
    const rel = Array.from(rels?.getElementsByTagNameNS(NS_PKG_RELS, "Relationship") || []).find(r => r.getAttribute("Id") === relId);
    const target = rel?.getAttribute("Target");
    if (!target || rel?.getAttribute("TargetMode") === "External") {
      return { url: "" };
    }

    const path = resolveTarget(target, partPath);
    const file = this._zip.file(path);
    const ext = path.split(".").pop()?.toLowerCase() || "";
    const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", bmp: "image/bmp", webp: "image/webp" }[ext];
    if (!file || !mime) {
      return { url: "" };
    }

    const blob = new Blob([await file.async("arraybuffer")], { type: mime });
    const url = URL.createObjectURL(blob);
    this._objectUrls.push(url);
    return { url };
  }

  private async ensurePNGContentType(): Promise<void> {
    const path = "[Content_Types].xml";
    const doc = await this.readXML(path);
    if (!doc) {
      throw new Error("Template is missing [Content_Types].xml");
    }

    const defaults = Array.from(doc.documentElement.getElementsByTagNameNS(NS_CONTENT_TYPES, "Default"));
    if (defaults.some(def => (def.getAttribute("Extension") || "").toLowerCase() === "png")) {
      return;
    }

    const pngDefault = doc.createElementNS(NS_CONTENT_TYPES, "Default");
    pngDefault.setAttribute("Extension", "png");
    pngDefault.setAttribute("ContentType", "image/png");
    doc.documentElement.insertBefore(pngDefault, doc.documentElement.firstChild);
    this._zip.file(path, serializeXML(doc));
  }

  private async readXML(path: string): Promise<Document | null> {
    if (this._xmlCache.has(path)) {
      return this._xmlCache.get(path) || null;
    }

    const file = this._zip.file(path);
    let doc: Document | null = null;
    if (file) {
      doc = new DOMParser().parseFromString(await file.async("string"), "application/xml");
      if (doc.getElementsByTagName("parsererror").length > 0) {
        throw new Error(`Failed to read ${path} from template`);
      }
    }
    this._xmlCache.set(path, doc);
    return doc;
  }
}

function emptyElement(): PptxPreviewElement {
  return {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    fill: "",
    border: "",
    imageUrl: "",
    imageMissing: false,
    label: "",
    paragraphs: [],
    verticalAlign: "top",
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    slotId: "",
  };
}

function makeSlotId(slidePath: string, element: Element): string {
  return `${slidePath}#${element.localName}-${getShapeId(element)}`;
}

function findSlotId(slide: ParsedSlide, element: Element): string {
  for (const [id, el] of slide.slotElements) {
    if (el === element) {
      return id;
    }
  }
  return "";
}

function getShapeId(element: Element): string {
  return element.firstElementChild?.firstElementChild?.getAttribute("id") || "0";
}

function getShapeDescription(element: Element): string {
  return element.firstElementChild?.firstElementChild?.getAttribute("descr") || "";
}

function relsPathFor(path: string): string {
  const slash = path.lastIndexOf("/");
  return `${path.substring(0, slash)}/_rels/${path.substring(slash + 1)}.rels`;
}

function createEmptyRels(): Document {
  return new DOMParser().parseFromString(`<Relationships xmlns="${NS_PKG_RELS}"></Relationships>`, "application/xml");
}

function serializeXML(doc: Document): string {
  const xml = new XMLSerializer().serializeToString(doc);
  return xml.startsWith("<?xml") ? xml : XML_DECLARATION + xml;
}

function childNS(element: Element | null | undefined, ns: string, localName: string): Element | null {
  if (!element) {
    return null;
  }
  for (const child of Array.from(element.children)) {
    if (child.namespaceURI === ns && child.localName === localName) {
      return child;
    }
  }
  return null;
}

function getPlaceholderInfo(shape: Element): { idx: string | null; type: string } | null {
  const ph = childNS(childNS(childNS(shape, NS_P, "nvSpPr"), NS_P, "nvPr"), NS_P, "ph");
  return ph ? { idx: ph.getAttribute("idx"), type: ph.getAttribute("type") || "body" } : null;
}

function getShapeText(shape: Element): string {
  const txBody = childNS(shape, NS_P, "txBody");
  if (!txBody) {
    return "";
  }
  return Array.from(txBody.getElementsByTagNameNS(NS_A, "t"))
    .map(t => t.textContent || "")
    .join("");
}

function getParagraphRuns(p: Element): Element[] {
  return Array.from(p.children).filter(child => child.namespaceURI === NS_A && child.localName === "r");
}

function getParagraphText(p: Element): string {
  return getParagraphRuns(p)
    .map(run => childNS(run, NS_A, "t")?.textContent || "")
    .join("");
}

function replaceTextMarkers(doc: Document, getValue: (marker: MarkerLocation) => string | null): boolean {
  let changed = false;
  Array.from(doc.getElementsByTagNameNS(NS_A, "p")).forEach((p, paragraph) => {
    let occurrence = 0;
    const replace = (text: string) =>
      text.replace(
        new RegExp(TEXT_MARKER_SOURCE, "gi"),
        (marker, tag, field) => getValue({ tag: tag?.toLowerCase() || null, field, paragraph, occurrence: occurrence++ }) ?? marker
      );

    const joined = getParagraphText(p);
    if (replace(joined) === joined) {
      return;
    }

    occurrence = 0;
    joinSplitMarkers(p);
    for (const run of getParagraphRuns(p)) {
      const t = childNS(run, NS_A, "t");
      if (t?.textContent) {
        t.textContent = replace(t.textContent);
      }
    }
    changed = true;
  });
  return changed;
}

function splitMarkerSegments(text: string, slidePath: string, paragraph: number | undefined): { text: string; markerId: string }[] {
  const segments: { text: string; markerId: string }[] = [];
  let last = 0;
  let occurrence = 0;
  for (const match of text.matchAll(new RegExp(TEXT_MARKER_SOURCE, "gi"))) {
    if (match.index! > last) {
      segments.push({ text: text.substring(last, match.index!), markerId: "" });
    }
    const markerId = slidePath && paragraph !== undefined ? makeMarkerId(slidePath, paragraph, occurrence) : "";
    segments.push({ text: match[0], markerId });
    occurrence++;
    last = match.index! + match[0].length;
  }
  if (last < text.length) {
    segments.push({ text: text.substring(last), markerId: "" });
  }
  return segments;
}

function joinSplitMarkers(p: Element): void {
  const texts = getParagraphRuns(p)
    .map(run => childNS(run, NS_A, "t"))
    .filter((t): t is Element => !!t);
  const starts: number[] = [];
  let length = 0;
  for (const t of texts) {
    starts.push(length);
    length += (t.textContent || "").length;
  }
  const runAt = (offset: number) => starts.findIndex((start, i) => offset >= start && (i === starts.length - 1 || offset < starts[i + 1]));

  const joined = texts.map(t => t.textContent || "").join("");
  // owner[i] is the run that run i's text has been moved into
  const owner = texts.map((_, i) => i);
  for (const match of joined.matchAll(new RegExp(TEXT_MARKER_SOURCE, "gi"))) {
    const start = runAt(match.index!);
    const last = runAt(match.index! + match[0].length - 1);
    const target = owner[start];
    for (let i = start + 1; i <= last; i++) {
      if (owner[i] === i) {
        texts[target].textContent = (texts[target].textContent || "") + (texts[i].textContent || "");
        texts[i].textContent = "";
        owner[i] = target;
      }
    }
  }
  owner.forEach((target, i) => target !== i && texts[i].parentElement?.remove());
}

function readXfrmBounds(xfrm: Element | null): Bounds | null {
  const off = childNS(xfrm, NS_A, "off");
  const ext = childNS(xfrm, NS_A, "ext");
  if (!off || !ext) {
    return null;
  }

  const bounds = {
    x: parseInt(off.getAttribute("x") || "", 10),
    y: parseInt(off.getAttribute("y") || "", 10),
    width: parseInt(ext.getAttribute("cx") || "", 10),
    height: parseInt(ext.getAttribute("cy") || "", 10),
  };
  return Object.values(bounds).every(isFinite) ? bounds : null;
}

function getShapeBounds(shape: Element): Bounds | null {
  return readXfrmBounds(childNS(childNS(shape, NS_P, "spPr"), NS_A, "xfrm"));
}

function getFrameBounds(frame: Element): Bounds | null {
  return readXfrmBounds(childNS(frame, NS_P, "xfrm"));
}

function composeGroupTransform(group: Element, parent: Transform): Transform {
  const xfrm = childNS(childNS(group, NS_P, "grpSpPr"), NS_A, "xfrm");
  const outer = readXfrmBounds(xfrm);
  const chOff = childNS(xfrm, NS_A, "chOff");
  const chExt = childNS(xfrm, NS_A, "chExt");
  if (!outer || !chOff || !chExt) {
    return parent;
  }

  const childX = parseInt(chOff.getAttribute("x") || "0", 10);
  const childY = parseInt(chOff.getAttribute("y") || "0", 10);
  const scaleX = outer.width / (parseInt(chExt.getAttribute("cx") || "0", 10) || outer.width || 1);
  const scaleY = outer.height / (parseInt(chExt.getAttribute("cy") || "0", 10) || outer.height || 1);

  return bounds =>
    parent({
      x: outer.x + (bounds.x - childX) * scaleX,
      y: outer.y + (bounds.y - childY) * scaleY,
      width: bounds.width * scaleX,
      height: bounds.height * scaleY,
    });
}

function findPlaceholder(doc: Document, idx: string | null, type: string): Element | null {
  const shapes = Array.from(doc.getElementsByTagNameNS(NS_P, "sp"));

  if (idx !== null) {
    const byIdx = shapes.find(shape => getPlaceholderInfo(shape)?.idx === idx);
    if (byIdx) {
      return byIdx;
    }
  }
  return shapes.find(shape => getPlaceholderInfo(shape)?.type === type) || null;
}

function resolveColor(container: Element | null | undefined, theme: SlideTheme): string | null {
  if (!container) {
    return null;
  }

  const colorElem = Array.from(container.children).find(
    child => child.namespaceURI === NS_A && ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"].includes(child.localName)
  );
  if (!colorElem) {
    return null;
  }

  let hex = "";
  const val = colorElem.getAttribute("val") || "";
  switch (colorElem.localName) {
    case "srgbClr":
      hex = "#" + val;
      break;
    case "sysClr":
      hex = "#" + (colorElem.getAttribute("lastClr") || "000000");
      break;
    case "schemeClr": {
      const mapped = theme.clrMap.get(val) || val;
      hex = theme.colors.get(mapped) || "";
      break;
    }
    case "prstClr":
      return val;
    default:
      return null;
  }
  if (!/^#[0-9a-f]{6}$/i.test(hex)) {
    return null;
  }

  return applyColorModifiers(hex, colorElem);
}

function applyColorModifiers(hex: string, colorElem: Element): string {
  let r = parseInt(hex.substring(1, 3), 16) / 255;
  let g = parseInt(hex.substring(3, 5), 16) / 255;
  let b = parseInt(hex.substring(5, 7), 16) / 255;
  let alpha = 1;

  const mod = (name: string) => {
    const el = childNS(colorElem, NS_A, name);
    return el ? parseInt(el.getAttribute("val") || "100000", 10) / 100000 : null;
  };

  const lumMod = mod("lumMod");
  const lumOff = mod("lumOff");
  if (lumMod !== null || lumOff !== null) {
    let [h, s, l] = rgbToHsl(r, g, b);
    l = Math.min(1, Math.max(0, l * (lumMod ?? 1) + (lumOff ?? 0)));
    [r, g, b] = hslToRgb(h, s, l);
  }

  const shade = mod("shade");
  if (shade !== null) {
    [r, g, b] = [r * shade, g * shade, b * shade];
  }
  const tint = mod("tint");
  if (tint !== null) {
    [r, g, b] = [r + (1 - r) * (1 - tint), g + (1 - g) * (1 - tint), b + (1 - b) * (1 - tint)];
  }
  alpha = mod("alpha") ?? alpha;

  const to255 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return `rgba(${to255(r)}, ${to255(g)}, ${to255(b)}, ${alpha})`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    return [l, l, l];
  }
  const hue = (p: number, q: number, t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
}

function resolveStyleRef(style: Element | null, refName: string, theme: SlideTheme): { color: string; imageUrl: string } | null {
  const ref = childNS(style, NS_A, refName);
  if (!ref || ref.getAttribute("idx") === "0") {
    return null;
  }
  const color = resolveColor(ref, theme);
  return color ? { color, imageUrl: "" } : null;
}

function addRelationship(rels: Document, type: string, target: string): string {
  const root = rels.documentElement;
  const usedIds = new Set(Array.from(root.getElementsByTagNameNS(NS_PKG_RELS, "Relationship")).map(rel => rel.getAttribute("Id")));

  let id = "";
  for (let i = 1; !id || usedIds.has(id); i++) {
    id = `rIdPixlise${i}`;
  }

  const rel = rels.createElementNS(NS_PKG_RELS, "Relationship");
  rel.setAttribute("Id", id);
  rel.setAttribute("Type", type);
  rel.setAttribute("Target", target);
  root.appendChild(rel);
  return id;
}

function createXfrm(doc: Document, bounds: Bounds): Element {
  const xfrm = doc.createElementNS(NS_A, "a:xfrm");
  const off = doc.createElementNS(NS_A, "a:off");
  off.setAttribute("x", String(Math.round(bounds.x)));
  off.setAttribute("y", String(Math.round(bounds.y)));
  const ext = doc.createElementNS(NS_A, "a:ext");
  ext.setAttribute("cx", String(Math.round(bounds.width)));
  ext.setAttribute("cy", String(Math.round(bounds.height)));
  xfrm.append(off, ext);
  return xfrm;
}

function createRectGeometry(doc: Document): Element {
  const prstGeom = doc.createElementNS(NS_A, "a:prstGeom");
  prstGeom.setAttribute("prst", "rect");
  prstGeom.appendChild(doc.createElementNS(NS_A, "a:avLst"));
  return prstGeom;
}

function createPicture(doc: Document, shapeId: string, name: string, relId: string, bounds: Bounds): Element {
  const p = (tag: string) => doc.createElementNS(NS_P, `p:${tag}`);
  const a = (tag: string) => doc.createElementNS(NS_A, `a:${tag}`);

  const pic = p("pic");

  const nvPicPr = p("nvPicPr");
  const cNvPr = p("cNvPr");
  cNvPr.setAttribute("id", shapeId);
  cNvPr.setAttribute("name", name);
  cNvPr.setAttribute("descr", name);
  const cNvPicPr = p("cNvPicPr");
  const picLocks = a("picLocks");
  picLocks.setAttribute("noChangeAspect", "1");
  cNvPicPr.appendChild(picLocks);
  nvPicPr.append(cNvPr, cNvPicPr, p("nvPr"));

  const blipFill = p("blipFill");
  const blip = a("blip");
  blip.setAttributeNS(NS_R, "r:embed", relId);
  const stretch = a("stretch");
  stretch.appendChild(a("fillRect"));
  blipFill.append(blip, stretch);

  const spPr = p("spPr");
  spPr.append(createXfrm(doc, bounds), createRectGeometry(doc));

  pic.append(nvPicPr, blipFill, spPr);
  return pic;
}

function createTagTextBox(doc: Document, shapeId: string, tag: string, bounds: Bounds): Element {
  const p = (name: string) => doc.createElementNS(NS_P, `p:${name}`);
  const a = (name: string) => doc.createElementNS(NS_A, `a:${name}`);

  const sp = p("sp");

  const nvSpPr = p("nvSpPr");
  const cNvPr = p("cNvPr");
  cNvPr.setAttribute("id", shapeId);
  cNvPr.setAttribute("name", tag);
  const cNvSpPr = p("cNvSpPr");
  cNvSpPr.setAttribute("txBox", "1");
  nvSpPr.append(cNvPr, cNvSpPr, p("nvPr"));

  const spPr = p("spPr");
  spPr.append(createXfrm(doc, bounds), createRectGeometry(doc));

  const txBody = p("txBody");
  const bodyPr = a("bodyPr");
  bodyPr.setAttribute("wrap", "square");
  const para = a("p");
  const run = a("r");
  const rPr = a("rPr");
  rPr.setAttribute("lang", "en-US");
  const t = a("t");
  t.textContent = tag;
  run.append(rPr, t);
  para.appendChild(run);
  txBody.append(bodyPr, a("lstStyle"), para);

  sp.append(nvSpPr, spPr, txBody);
  return sp;
}

function setTagShape(shape: Element, tag: string, noReplace: boolean): void {
  const texts = Array.from(childNS(shape, NS_P, "txBody")?.getElementsByTagNameNS(NS_A, "t") || []);
  texts.forEach((t, i) => (t.textContent = i === 0 ? tag : ""));

  const cNvPr = shape.firstElementChild?.firstElementChild;
  if (!cNvPr) {
    return;
  }
  if (noReplace) {
    cNvPr.setAttribute("descr", NO_REPLACE_MARKER);
  } else if (cNvPr.getAttribute("descr") === NO_REPLACE_MARKER) {
    cNvPr.removeAttribute("descr");
  }
}

function fitWithin(bounds: Bounds, imageWidth: number, imageHeight: number): Bounds {
  if (imageWidth <= 0 || imageHeight <= 0) {
    return bounds;
  }

  const scale = Math.min(bounds.width / imageWidth, bounds.height / imageHeight);
  const width = Math.round(imageWidth * scale);
  const height = Math.round(imageHeight * scale);
  return {
    x: Math.round(bounds.x + (bounds.width - width) / 2),
    y: Math.round(bounds.y + (bounds.height - height) / 2),
    width,
    height,
  };
}

function resolveTarget(target: string, sourcePath: string): string {
  if (target.startsWith("/")) {
    return target.substring(1);
  }

  const parts = sourcePath.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") {
      parts.pop();
    } else if (segment !== ".") {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

function getRelTarget(rels: Document, type: string, sourcePath: string): string | null {
  const rel = Array.from(rels.getElementsByTagNameNS(NS_PKG_RELS, "Relationship")).find(r => r.getAttribute("Type") === type);
  const target = rel?.getAttribute("Target");
  return target ? resolveTarget(target, sourcePath) : null;
}
