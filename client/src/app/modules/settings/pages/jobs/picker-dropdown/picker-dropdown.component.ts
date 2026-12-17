import { Component, EventEmitter, Input, Output, ViewChild } from "@angular/core";

import { WidgetSettingsMenuComponent } from "src/app/modules/pixlisecore/pixlisecore.module";

export type PickerItem = {
  id: string;
  label: string;
  // Second line, kept short
  detail?: string;
  tooltip?: string;
  // Items are grouped under these headings, in the order they first appear
  section?: string;
  // Used for "Recent" sorting, eg modified time
  sortValue?: number;
};

// Searchable dropdown in the style of the tag picker, for picking one or several items
@Component({
  standalone: false,
  selector: "picker-dropdown",
  templateUrl: "./picker-dropdown.component.html",
  styleUrls: ["./picker-dropdown.component.scss"],
})
export class PickerDropdownComponent {
  @ViewChild(WidgetSettingsMenuComponent) menu?: WidgetSettingsMenuComponent;

  @Input() items: PickerItem[] = [];
  @Input() selectedIds: string[] = [];
  @Input() multiple: boolean = false;
  @Input() placeholder: string = "Select...";
  @Input() searchPlaceholder: string = "Search...";

  @Output() selectionChange = new EventEmitter<string[]>();

  search: string = "";
  sortByName: boolean = false;

  get hasSortValues(): boolean {
    return this.items.some(item => item.sortValue !== undefined);
  }

  get buttonLabel(): string {
    const labels = this.items.filter(item => this.selectedIds.includes(item.id)).map(item => item.label);
    return labels.length > 0 ? labels.join(", ") : this.placeholder;
  }

  get buttonTooltip(): string {
    const selected = this.items.filter(item => this.selectedIds.includes(item.id));
    return selected.length === 1 ? selected[0].tooltip || selected[0].label : selected.map(item => item.label).join("\n");
  }

  get sections(): { name: string; items: PickerItem[] }[] {
    const search = this.search.trim().toLowerCase();
    const matching = this.items.filter(item => !search || `${item.label} ${item.detail || ""} ${item.tooltip || ""}`.toLowerCase().includes(search));

    const sorted = this.hasSortValues
      ? [...matching].sort((a, b) =>
          this.sortByName ? a.label.localeCompare(b.label, undefined, { sensitivity: "base" }) : (b.sortValue || 0) - (a.sortValue || 0)
        )
      : matching;

    const sections: { name: string; items: PickerItem[] }[] = [];
    for (const item of sorted) {
      const name = item.section || "";
      let section = sections.find(s => s.name === name);
      if (!section) {
        section = { name, items: [] };
        sections.push(section);
      }
      section.items.push(item);
    }

    // Keep sections in the order they first appear in the unsorted list
    const order = Array.from(new Set(this.items.map(item => item.section || "")));
    return sections.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  }

  isSelected(item: PickerItem): boolean {
    return this.selectedIds.includes(item.id);
  }

  onOpen(): void {
    this.search = "";
    setTimeout(() => (document.querySelector(".picker-dropdown-panel input") as HTMLInputElement | null)?.focus());
  }

  onSelect(item: PickerItem): void {
    if (!this.multiple) {
      this.menu?.close();
      if (!this.isSelected(item)) {
        this.selectionChange.emit([item.id]);
      }
      return;
    }

    const ids = this.isSelected(item) ? this.selectedIds.filter(id => id !== item.id) : [...this.selectedIds, item.id];
    this.selectionChange.emit(ids);
  }

  onEnter(): void {
    const first = this.sections[0]?.items[0];
    if (first) {
      this.onSelect(first);
    }
  }
}
