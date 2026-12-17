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


import { CdkConnectedOverlay, ConnectedPosition } from "@angular/cdk/overlay";
import { Component, ElementRef, EventEmitter, HostBinding, Input, Output, ViewChild } from "@angular/core";

export type TemplatePickerOption = {
  value: string;
  label: string;
  // Sub-heading the option is listed under within its group (eg the chart name), "" for none
  section: string;
};

export type TemplatePickerGroup = {
  id: string;
  label: string;
  // Searched instead of the label, so eg "Tab 3:" doesn't make every option match "tab"
  searchText: string;
  options: TemplatePickerOption[];
};

// Picker for what goes into a template slot (a text field or a chart box): opens a searchable list with a
// collapsible section per group. "inline" shows as a chip within text, "box" as a dropdown button
@Component({
  standalone: false,
  selector: "template-picker",
  templateUrl: "./template-picker.component.html",
  styleUrls: ["./template-picker.component.scss"],
})
export class TemplatePickerComponent {
  @ViewChild("searchInput") searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild("groupList") groupList?: ElementRef<HTMLElement>;
  @ViewChild(CdkConnectedOverlay) overlay?: CdkConnectedOverlay;

  @Input() value = "";
  @Input() displayLabel = "";
  @Input() invalid = false;
  @Input() triggerStyle: "inline" | "box" = "inline";
  @Input() searchPlaceholder = "Search...";
  @Input() defaultExpandedGroupIds: string[] = [];
  // Shown above the groups, always visible when not searching (eg "Don't Replace")
  @Input() pinnedOptions: TemplatePickerOption[] = [];
  @Input() groups: TemplatePickerGroup[] = [];
  @Input() getPreview: (value: string) => string = () => "";

  @Output() valueChange = new EventEmitter<string>();
  // Emitted when a group is shown so its option previews can be loaded
  @Output() groupsShown = new EventEmitter<TemplatePickerGroup[]>();

  readonly positions: ConnectedPosition[] = [
    { originX: "start", originY: "bottom", overlayX: "start", overlayY: "top", offsetY: 4 },
    { originX: "start", originY: "top", overlayX: "start", overlayY: "bottom", offsetY: -4 },
    { originX: "end", originY: "bottom", overlayX: "end", overlayY: "top", offsetY: 4 },
    { originX: "end", originY: "top", overlayX: "end", overlayY: "bottom", offsetY: -4 },
  ];

  @HostBinding("class.box") get isBox(): boolean {
    return this.triggerStyle === "box";
  }

  isOpen = false;
  search = "";
  visibleGroups: TemplatePickerGroup[] = [];
  visiblePinned: TemplatePickerOption[] = [];
  private _expanded = new Set<string>();

  get isSearching(): boolean {
    return this.search.trim().length > 0;
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open(): void {
    this.search = "";
    this._expanded = new Set(this.defaultExpandedGroupIds);
    const current = this.groups.find(group => group.options.some(option => this.isSelected(option)));
    if (current) {
      this._expanded.add(current.id);
    }
    this.updateVisibleGroups();
    this.groupsShown.emit(this.groups.filter(group => this._expanded.has(group.id)));
    this.isOpen = true;
  }

  close(): void {
    this.isOpen = false;
  }

  onAttached(): void {
    setTimeout(() => {
      this.searchInput?.nativeElement.focus();
      document.querySelector(".template-picker-panel .option.selected")?.scrollIntoView({ block: "center" });
    });
  }

  onSearch(): void {
    if (this.isSearching) {
      // Previews are searchable too, so make sure they're all being loaded
      this.groupsShown.emit(this.groups);
    }
    this.updateVisibleGroups();
    if (this.groupList) {
      this.groupList.nativeElement.scrollTop = 0;
    }
  }

  onSearchEnter(): void {
    const first = this.visiblePinned[0] || this.visibleGroups[0]?.options[0];
    if (this.isSearching && first) {
      this.select(first);
    }
  }

  isExpanded(group: TemplatePickerGroup): boolean {
    return this.isSearching || this._expanded.has(group.id);
  }

  toggleGroup(group: TemplatePickerGroup): void {
    if (this.isSearching) {
      return;
    }
    if (this._expanded.has(group.id)) {
      this._expanded.delete(group.id);
    } else {
      this._expanded.add(group.id);
      this.groupsShown.emit([group]);
    }
  }

  isSelected(option: TemplatePickerOption): boolean {
    return option.value.toLowerCase() === (this.value || "").toLowerCase();
  }

  showSection(group: TemplatePickerGroup, idx: number): boolean {
    const option = group.options[idx];
    return !!option.section && option.section !== group.options[idx - 1]?.section;
  }

  select(option: TemplatePickerOption): void {
    this.close();
    if (!this.isSelected(option)) {
      this.valueChange.emit(option.value);
    }
  }

  private updateVisibleGroups(): void {
    const terms = this.search.toLowerCase().split(/\s+/).filter(term => term.length > 0);
    if (terms.length === 0) {
      this.visibleGroups = this.groups;
      this.visiblePinned = this.pinnedOptions;
      return;
    }

    const matches = (option: TemplatePickerOption, groupText: string) => {
      const text = [groupText, option.section, option.label, option.value, this.getPreview(option.value)].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    };
    this.visiblePinned = this.pinnedOptions.filter(option => matches(option, ""));
    this.visibleGroups = this.groups
      .map(group => ({ ...group, options: group.options.filter(option => matches(option, group.searchText)) }))
      .filter(group => group.options.length > 0);
  }
}
