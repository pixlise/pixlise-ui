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
const REL_TYPE_LAYOUT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout";
const REL_TYPE_MASTER = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster";
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const TAG_REGEX = /^(\d+)-([a-z0-9]+(?:-[a-z0-9]+)*)-(\d+)$/i;
const SLIDE_PATH_REGEX = /^ppt\/slides\/slide(\d+)\.xml$/;

export const EMU_PER_PIXEL = 9525; // 96 DPI

export type PptxChartTag = {
  tag: string;
  tabIndex: number;
  widgetType: string;
  count: number;
};

export type PptxPlaceholder = PptxChartTag & {
  slideNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PptxChartImage = {
  png: Blob;
  width: number;
  height: number;
};

type Bounds = { x: number; y: number; width: number; height: number };

type ParsedSlide = {
  path: string;
  number: number;
  doc: Document;
  relsPath: string;
  rels: Document;
  shapes: { element: Element; placeholder: PptxPlaceholder }[];
};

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

export async function getPNGSize(png: Blob): Promise<{ width: number; height: number }> {
  const header = new DataView(await png.slice(0, 24).arrayBuffer());
  return { width: header.getUint32(16), height: header.getUint32(20) };
}

export class PptxTemplate {
  private _slides: ParsedSlide[] = [];

  private constructor(private _zip: JSZip) {}

  static async load(data: Blob | ArrayBuffer): Promise<PptxTemplate> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(data);
    } catch (err) {
      throw new Error("Template is not a valid .pptx file");
    }

    if (!zip.file("ppt/presentation.xml")) {
      throw new Error("Template is not a valid .pptx file (no presentation found)");
    }

    const template = new PptxTemplate(zip);
    await template.parseSlides();
    return template;
  }

  get placeholders(): PptxPlaceholder[] {
    return this._slides.flatMap(slide => slide.shapes.map(shape => shape.placeholder));
  }

  async fill(images: Map<string, PptxChartImage>): Promise<Blob> {
    let mediaCounter = 0;
    let usedPng = false;

    for (const slide of this._slides) {
      let changed = false;

      for (const shape of slide.shapes) {
        const image = images.get(shape.placeholder.tag);
        if (!image) {
          continue;
        }

        let mediaPath = "";
        do {
          mediaCounter++;
          mediaPath = `ppt/media/pixlise-chart-${mediaCounter}.png`;
        } while (this._zip.file(mediaPath));
        this._zip.file(mediaPath, image.png);

        const relId = this.addImageRelationship(slide.rels, `../media/pixlise-chart-${mediaCounter}.png`);
        this.replaceShapeWithPicture(slide.doc, shape.element, shape.placeholder, image, relId);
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

    return this._zip.generateAsync({
      type: "blob",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      compression: "DEFLATE",
    });
  }

  private async parseSlides(): Promise<void> {
    const slidePaths = Object.keys(this._zip.files)
      .filter(path => SLIDE_PATH_REGEX.test(path))
      .sort((a, b) => slideNumber(a) - slideNumber(b));

    for (const path of slidePaths) {
      const doc = await this.readXML(path);
      if (!doc) {
        continue;
      }

      const relsPath = path.replace(/^ppt\/slides\//, "ppt/slides/_rels/") + ".rels";
      const rels = (await this.readXML(relsPath)) || createEmptyRels();
      const slide: ParsedSlide = { path, number: slideNumber(path), doc, relsPath, rels, shapes: [] };

      for (const element of Array.from(doc.getElementsByTagNameNS(NS_P, "sp"))) {
        const tag = parseChartTag(getShapeText(element));
        if (!tag) {
          continue;
        }

        const bounds = getShapeBounds(element) || (await this.getInheritedBounds(element, path, rels));
        if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
          continue;
        }

        slide.shapes.push({ element, placeholder: { ...tag, slideNumber: slide.number, ...bounds } });
      }

      this._slides.push(slide);
    }
  }

  private async getInheritedBounds(shape: Element, slidePath: string, slideRels: Document): Promise<Bounds | null> {
    const ph = findPath(shape, [
      [NS_P, "nvSpPr"],
      [NS_P, "nvPr"],
      [NS_P, "ph"],
    ]);
    if (!ph) {
      return null;
    }

    const idx = ph.getAttribute("idx");
    const type = ph.getAttribute("type") || "body";

    const layoutPath = getRelTarget(slideRels, REL_TYPE_LAYOUT, slidePath);
    const layout = layoutPath ? await this.readXML(layoutPath) : null;
    if (!layoutPath || !layout) {
      return null;
    }

    const layoutShape = findPlaceholder(layout, idx, type);
    const layoutBounds = layoutShape ? getShapeBounds(layoutShape) : null;
    if (layoutBounds) {
      return layoutBounds;
    }

    const layoutRels = await this.readXML(relsPathFor(layoutPath));
    const masterPath = layoutRels ? getRelTarget(layoutRels, REL_TYPE_MASTER, layoutPath) : null;
    const master = masterPath ? await this.readXML(masterPath) : null;
    if (!master) {
      return null;
    }

    const masterShape = findPlaceholder(master, null, type);
    return masterShape ? getShapeBounds(masterShape) : null;
  }

  private addImageRelationship(rels: Document, target: string): string {
    const root = rels.documentElement;
    const usedIds = new Set(Array.from(root.getElementsByTagNameNS(NS_PKG_RELS, "Relationship")).map(rel => rel.getAttribute("Id")));

    let id = "";
    for (let i = 1; !id || usedIds.has(id); i++) {
      id = `rIdPixlise${i}`;
    }

    const rel = rels.createElementNS(NS_PKG_RELS, "Relationship");
    rel.setAttribute("Id", id);
    rel.setAttribute("Type", REL_TYPE_IMAGE);
    rel.setAttribute("Target", target);
    root.appendChild(rel);
    return id;
  }

  private replaceShapeWithPicture(doc: Document, shape: Element, placeholder: PptxPlaceholder, image: PptxChartImage, relId: string): void {
    const fitted = fitWithin(placeholder, image.width, image.height);
    const cNvPr = findPath(shape, [
      [NS_P, "nvSpPr"],
      [NS_P, "cNvPr"],
    ]);

    const p = (name: string) => doc.createElementNS(NS_P, `p:${name}`);
    const a = (name: string) => doc.createElementNS(NS_A, `a:${name}`);

    const pic = p("pic");

    const nvPicPr = p("nvPicPr");
    const picCNvPr = p("cNvPr");
    picCNvPr.setAttribute("id", cNvPr?.getAttribute("id") || "0");
    picCNvPr.setAttribute("name", placeholder.tag);
    picCNvPr.setAttribute("descr", placeholder.tag);
    const cNvPicPr = p("cNvPicPr");
    const picLocks = a("picLocks");
    picLocks.setAttribute("noChangeAspect", "1");
    cNvPicPr.appendChild(picLocks);
    nvPicPr.append(picCNvPr, cNvPicPr, p("nvPr"));

    const blipFill = p("blipFill");
    const blip = a("blip");
    blip.setAttributeNS(NS_R, "r:embed", relId);
    const stretch = a("stretch");
    stretch.appendChild(a("fillRect"));
    blipFill.append(blip, stretch);

    const spPr = p("spPr");
    const xfrm = a("xfrm");
    const off = a("off");
    off.setAttribute("x", String(fitted.x));
    off.setAttribute("y", String(fitted.y));
    const ext = a("ext");
    ext.setAttribute("cx", String(fitted.width));
    ext.setAttribute("cy", String(fitted.height));
    xfrm.append(off, ext);
    const prstGeom = a("prstGeom");
    prstGeom.setAttribute("prst", "rect");
    prstGeom.appendChild(a("avLst"));
    spPr.append(xfrm, prstGeom);

    pic.append(nvPicPr, blipFill, spPr);
    shape.parentNode?.replaceChild(pic, shape);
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
    const file = this._zip.file(path);
    if (!file) {
      return null;
    }
    const doc = new DOMParser().parseFromString(await file.async("string"), "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) {
      throw new Error(`Failed to read ${path} from template`);
    }
    return doc;
  }
}

function slideNumber(path: string): number {
  return parseInt(SLIDE_PATH_REGEX.exec(path)?.[1] || "0", 10);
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

function childNS(element: Element | null, ns: string, localName: string): Element | null {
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

function findPath(element: Element, path: [string, string][]): Element | null {
  let current: Element | null = element;
  for (const [ns, name] of path) {
    current = childNS(current, ns, name);
  }
  return current;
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

function getShapeBounds(shape: Element): Bounds | null {
  const xfrm = findPath(shape, [
    [NS_P, "spPr"],
    [NS_A, "xfrm"],
  ]);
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

function findPlaceholder(doc: Document, idx: string | null, type: string): Element | null {
  const shapes = Array.from(doc.getElementsByTagNameNS(NS_P, "sp"));
  const getPh = (shape: Element) =>
    findPath(shape, [
      [NS_P, "nvSpPr"],
      [NS_P, "nvPr"],
      [NS_P, "ph"],
    ]);

  if (idx !== null) {
    const byIdx = shapes.find(shape => getPh(shape)?.getAttribute("idx") === idx);
    if (byIdx) {
      return byIdx;
    }
  }
  return shapes.find(shape => (getPh(shape)?.getAttribute("type") || "body") === type && getPh(shape) !== null) || null;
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

function getRelTarget(rels: Document, type: string, sourcePath: string): string | null {
  const rel = Array.from(rels.getElementsByTagNameNS(NS_PKG_RELS, "Relationship")).find(r => r.getAttribute("Type") === type);
  const target = rel?.getAttribute("Target");
  if (!target) {
    return null;
  }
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
