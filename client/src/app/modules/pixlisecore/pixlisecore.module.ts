import { NgModule } from "@angular/core";
import { CommonModule } from "@angular/common";
import { OverlayModule } from "@angular/cdk/overlay";
import { FormsModule } from "@angular/forms";
import { MatSnackBarModule } from "@angular/material/snack-bar";
import { DragDropModule } from "@angular/cdk/drag-drop";
import { ScrollingModule } from "@angular/cdk/scrolling";
import { MatMenuModule } from "@angular/material/menu";

import { MaterialModule } from "../material.module";
import { NgxDropzoneModule } from "ngx-dropzone";

import { WaitSpinnerComponent } from "./components/atoms/wait-spinner/wait-spinner.component";
import { MultiStateButtonComponent } from "./components/atoms/buttons/multi-state-button/multi-state-button.component";
import { PanelFoldoutButtonComponent } from "./components/atoms/buttons/panel-foldout-button/panel-foldout-button.component";
import { PushButtonComponent } from "./components/atoms/buttons/push-button/push-button.component";
import { TwoStateEditButtonComponent } from "./components/atoms/buttons/two-state-edit-button/two-state-edit-button.component";
import { IconButtonComponent } from "./components/atoms/buttons/icon-button/icon-button.component";
import { TwoStateButtonComponent } from "./components/atoms/buttons/two-state-button/two-state-button.component";
import { PlusMinusSwitchComponent } from "./components/atoms/buttons/two-state-button/plus-minus-switch.component";
import { SwitchButtonComponent } from "./components/atoms/buttons/switch-button/switch-button.component";
import { MultiSwitchButtonComponent } from "./components/atoms/buttons/multi-switch-button/multi-switch-button.component";
import { TwoStateIconButton } from "./components/atoms/buttons/two-state-button/two-state-icon-button.component";
import { TwoStatePushButton } from "./components/atoms/buttons/two-state-button/two-state-push-button.component";
import { TwoStateIconSwitchComponent } from "./components/atoms/buttons/two-state-button/two-state-icon-switch.component";

import { SelectionChangerComponent } from "./components/atoms/selection-changer/selection-changer.component";
import { SelectionOptionsComponent } from "./components/atoms/selection-changer/selection-options/selection-options.component";

import { WidgetDisplayMessageComponent } from "./components/atoms/widget-display-message/widget-display-message.component";
import { WidgetSettingsMenuComponent } from "./components/atoms/widget-settings-menu/widget-settings-menu.component";

import { BadgeComponent } from "./components/atoms/badge/badge.component";
import { AuthenticateComponent } from "./components/pages/authenticate/authenticate.component";

import { RouteNotFoundComponent } from "./components/pages/route-not-found/route-not-found.component";

import { SnackBarPopupComponent } from "./components/atoms/snackbar-popup/snackbar-popup.component";
import { SnackbarDetailsDialogComponent } from "./components/atoms/snackbar-popup/snackbar-details-dialog.component";
import { ActionButtonComponent } from "./components/atoms/buttons/action-button/action-button.component";
import { UserMenuPanelComponent } from "../../components/toolbar/user-menu-panel/user-menu-panel.component";
import { ConfirmDialogComponent } from "./components/atoms/buttons/action-button/confirm-dialog/confirm-dialog.component";
import { TwoStateIconPushButton } from "./components/atoms/buttons/two-state-button/two-state-icon-push-button.component";
import { MenuPanelHostComponent } from "./components/atoms/widget-settings-menu/menu-panel-host/menu-panel-host.component";
import { NotificationsMenuPanelComponent } from "src/app/components/toolbar/notifications-menu-panel/notifications-menu-panel.component";
import { HotkeysMenuPanelComponent } from "src/app/components/toolbar/hotkeys-menu-panel/hotkeys-menu-panel.component";
import { FilterBoxComponent } from "./components/atoms/filter-box/filter-box.component";
import { SliderComponent } from "./components/atoms/slider/slider.component";
import { RangeSliderComponent } from "./components/atoms/range-slider/range-slider.component";
import { PeriodicTableComponent } from "./components/atoms/periodic-table/periodic-table.component";
import { ElementTileComponent } from "./components/atoms/periodic-table/element-tile/element-tile.component";
import { StatusIndicatorComponent } from "./components/atoms/status-indicator/status-indicator.component";
import { SectionedSelectDialogComponent } from "./components/atoms/sectioned-select-dialog/sectioned-select-dialog.component";
import { RGBUPickerDropdownComponent } from "./components/atoms/rgbupicker-dropdown/rgbupicker-dropdown.component";
import { PickerDialogComponent } from "./components/atoms/picker-dialog/picker-dialog.component";
import { ReferencePickerComponent } from "./components/reference-picker/reference-picker.component";
import { ReferenceCSVUploadDialogComponent } from "./components/reference-csv-upload-dialog/reference-csv-upload-dialog.component";
import { SimpleReferencePickerComponent } from "./components/simple-reference-picker/simple-reference-picker.component";

import { QuantificationSelectorComponent } from "./components/atoms/quantification-selector/quantification-selector.component";
import { QuantSelectorPanelComponent } from "./components/atoms/quant-selector-panel/quant-selector-panel.component";
import { QuantificationListComponent } from "./components/atoms/quant-selector-panel/quantification-list/quantification-list.component";
import { QuantificationItemComponent } from "./components/atoms/quant-selector-panel/quantification-list/quantification-item/quantification-item.component";
import { ShareDialogComponent } from "./components/atoms/share-ownership-item/share-dialog/share-dialog.component";
import { ShareOwnershipItemButtonComponent } from "./components/atoms/share-ownership-item/share-ownership-item-button.component";
import { ImagePickerDialogComponent } from "src/app/modules/pixlisecore/components/atoms/image-picker-dialog/image-picker-dialog.component";
import { PMCSelectorDialogComponent } from "src/app/modules/pixlisecore/components/atoms/selection-changer/pmc-selector-dialog/pmc-selector-dialog.component";
import { ClosableListComponent } from "src/app/modules/pixlisecore/components/atoms/closable-list/closable-list.component";
import { MatAutocompleteModule } from "@angular/material/autocomplete";
import { LayerVisibilityDialogComponent } from "./components/atoms/layer-visibility-dialog/layer-visibility-dialog.component";
import { FeedbackDialogComponent } from "./components/feedback-dialog/feedback-dialog.component";
import { TableComponent } from "./components/atoms/table/table.component";
import { TextFileViewingDialogComponent } from "./components/atoms/text-file-viewing-dialog/text-file-viewing-dialog.component";
import { LayoutPreviewBoxComponent } from "./components/atoms/layout-preview-box/layout-preview-box.component";
import { UserIconComponent } from "./components/atoms/user-icon/user-icon.component";
import { GroupIconComponent } from "./components/atoms/group-icon/group-icon.component";
import { ConfirmInputDialogComponent } from "./components/atoms/buttons/action-button/confirm-input-dialog/confirm-input-dialog.component";
import { SearchableListComponent } from "./components/atoms/searchable-list/searchable-list.component";
import { WidgetSelectionDialogComponent } from "./components/widget-selection-dialog/widget-selection-dialog.component";

import { MagicLinkComponent } from "./components/pages/magiclink/magiclink.component";
import { WidgetSelectionButtonComponent } from "./components/widget-selection-dialog/widget-selection-button/widget-selection-button.component";
//import { AnalysisLayoutService } from "./services/analysis-layout.service";
import { AddCustomImageComponent, AddCustomImageParameters, AddCustomImageResult } from "./components/atoms/add-custom-image/add-custom-image.component";
import { ContextImagePickerComponent } from "./components/atoms/context-image-picker/context-image-picker.component";
import { WalkthroughInfoButtonComponent } from "./walkthrough/components/walkthrough-info-button/walkthrough-info-button.component";
import { WalkthroughOverlayComponent } from "./walkthrough/components/walkthrough-overlay/walkthrough-overlay.component";
import { WalkthroughTextDirective } from "./walkthrough/directives/walkthrough-text.directive";
import { WalkthroughFeatureDirective } from "./walkthrough/directives/walkthrough-feature.directive";
import { WalkthroughOpenDirective } from "./walkthrough/directives/walkthrough-open.directive";

export { RouteNotFoundComponent } from "./components/pages/route-not-found/route-not-found.component";
export { WidgetSettingsMenuComponent } from "./components/atoms/widget-settings-menu/widget-settings-menu.component";
export { APICommService } from "./services/apicomm.service";
export { APIDataService } from "./services/apidata.service";
export { APICachedDataService } from "./services/apicacheddata.service";
export { SnackbarService } from "./services/snackbar.service";
export { UsersService } from "./services/users.service";
export { ContextImageDataService } from "./services/context-image-data.service";
export { WidgetDataService } from "./services/widget-data.service";
export { DataSourceParams, RegionDataResults, RegionDataResultItem, DataUnit } from "./models/widget-data-source";
export { WidgetKeyItem } from "./models/widget-key-item";
export { SelectionService } from "./services/selection.service";
export { ExpressionValue, ExpressionReference, ExpressionReferences } from "./models/expression-references";
export { SliderComponent } from "./components/atoms/slider/slider.component";
export { PickerDialogComponent } from "./components/atoms/picker-dialog/picker-dialog.component";
export { ReferencePickerComponent, ReferencePickerData, ReferencePickerResponse } from "./components/reference-picker/reference-picker.component";
export {
  ReferenceCSVUploadDialogComponent,
  ReferenceCSVUploadData,
  ReferenceCSVUploadResponse,
} from "./components/reference-csv-upload-dialog/reference-csv-upload-dialog.component";
export { SimpleReferencePickerComponent } from "./components/simple-reference-picker/simple-reference-picker.component";
export {
  LayerOpacityChange,
  LayerVisibilityChange,
  LayerVisibilityDialogComponent,
  LayerVisibilitySection,
  LayerVisiblilityData } from "./components/atoms/layer-visibility-dialog/layer-visibility-dialog.component";
export { FeedbackDialogComponent } from "./components/feedback-dialog/feedback-dialog.component";
export { TableComponent } from "./components/atoms/table/table.component";
export { LayoutPreviewBoxComponent } from "./components/atoms/layout-preview-box/layout-preview-box.component";
export { UserIconComponent } from "./components/atoms/user-icon/user-icon.component";
export { GroupIconComponent } from "./components/atoms/group-icon/group-icon.component";
export { ConfirmInputDialogComponent } from "./components/atoms/buttons/action-button/confirm-input-dialog/confirm-input-dialog.component";
export { SearchableListComponent } from "./components/atoms/searchable-list/searchable-list.component";
export { ShareDialogComponent } from "./components/atoms/share-ownership-item/share-dialog/share-dialog.component";
export { ShareDialogData, ShareDialogResponse, SharingSubItem } from "./components/atoms/share-ownership-item/share-dialog/share-dialog.component"
export { AnalysisLayoutService, DefaultExpressions, NavigationTab } from "./services/analysis-layout.service";
export { WidgetSelectionDialogComponent } from "./components/widget-selection-dialog/widget-selection-dialog.component";
export { AddCustomImageComponent, AddCustomImageParameters, AddCustomImageResult } from "./components/atoms/add-custom-image/add-custom-image.component";
export { ContextImagePickerComponent } from "./components/atoms/context-image-picker/context-image-picker.component";
export { WalkthroughService } from "./walkthrough/services/walkthrough.service";
export { WalkthroughTextDirective } from "./walkthrough/directives/walkthrough-text.directive";
export { WalkthroughFeatureDirective } from "./walkthrough/directives/walkthrough-feature.directive";
export { WalkthroughOpenDirective } from "./walkthrough/directives/walkthrough-open.directive";

@NgModule({
  declarations: [
    WaitSpinnerComponent,
    BadgeComponent,
    ActionButtonComponent,
    PushButtonComponent,
    TwoStateButtonComponent,
    PlusMinusSwitchComponent,
    SwitchButtonComponent,
    MultiSwitchButtonComponent,
    TwoStateIconButton,
    TwoStatePushButton,
    TwoStateIconSwitchComponent,
    TwoStateIconPushButton,
    WidgetDisplayMessageComponent,
    WidgetSettingsMenuComponent,
    MenuPanelHostComponent,
    AuthenticateComponent,
    MagicLinkComponent,
    RouteNotFoundComponent,
    SnackBarPopupComponent,
    SnackbarDetailsDialogComponent,
    UserMenuPanelComponent,
    NotificationsMenuPanelComponent,
    HotkeysMenuPanelComponent,
    IconButtonComponent,
    ConfirmDialogComponent,
    ConfirmInputDialogComponent,
    FilterBoxComponent,
    SliderComponent,
    RangeSliderComponent,
    MultiStateButtonComponent,
    PeriodicTableComponent,
    ElementTileComponent,
    SelectionChangerComponent,
    SelectionOptionsComponent,
    StatusIndicatorComponent,
    SectionedSelectDialogComponent,
    PanelFoldoutButtonComponent,
    RGBUPickerDropdownComponent,
    PickerDialogComponent,
    ReferencePickerComponent,
    ReferenceCSVUploadDialogComponent,
    SimpleReferencePickerComponent,
    QuantificationSelectorComponent,
    QuantSelectorPanelComponent,
    QuantificationListComponent,
    QuantificationItemComponent,
    ShareDialogComponent,
    ShareOwnershipItemButtonComponent,
    ImagePickerDialogComponent,
    PMCSelectorDialogComponent,
    TwoStateEditButtonComponent,
    ClosableListComponent,
    LayerVisibilityDialogComponent,
    FeedbackDialogComponent,
    TableComponent,
    TextFileViewingDialogComponent,
    LayoutPreviewBoxComponent,
    UserIconComponent,
    GroupIconComponent,
    SearchableListComponent,
    WidgetSelectionDialogComponent,
    WidgetSelectionButtonComponent,
    AddCustomImageComponent,
    ContextImagePickerComponent,
    WalkthroughOverlayComponent,
    WalkthroughInfoButtonComponent
  ],
  imports: [
    CommonModule,
    OverlayModule,
    MaterialModule,
    FormsModule,
    MatAutocompleteModule,
    DragDropModule,
    ScrollingModule,
    MatMenuModule,
    NgxDropzoneModule,
    WalkthroughTextDirective,
    WalkthroughFeatureDirective,
    WalkthroughOpenDirective
  ],
  exports: [
    WaitSpinnerComponent,
    BadgeComponent,
    ActionButtonComponent,
    PushButtonComponent,
    TwoStateButtonComponent,
    PlusMinusSwitchComponent,
    SwitchButtonComponent,
    MultiSwitchButtonComponent,
    TwoStateIconButton,
    TwoStatePushButton,
    TwoStateIconSwitchComponent,
    TwoStateIconPushButton,
    WidgetDisplayMessageComponent,
    WidgetSettingsMenuComponent,
    MenuPanelHostComponent,
    AuthenticateComponent,
    MagicLinkComponent,
    RouteNotFoundComponent,
    IconButtonComponent,
    ConfirmDialogComponent,
    ConfirmInputDialogComponent,
    FormsModule,
    MaterialModule,
    MatSnackBarModule,
    FilterBoxComponent,
    SliderComponent,
    RangeSliderComponent,
    MultiStateButtonComponent,
    PeriodicTableComponent,
    ElementTileComponent,
    SelectionChangerComponent,
    SelectionOptionsComponent,
    StatusIndicatorComponent,
    PanelFoldoutButtonComponent,
    RGBUPickerDropdownComponent,
    PickerDialogComponent,
    ReferencePickerComponent,
    ReferenceCSVUploadDialogComponent,
    SimpleReferencePickerComponent,
    QuantificationSelectorComponent,
    ShareDialogComponent,
    ShareOwnershipItemButtonComponent,
    ImagePickerDialogComponent,
    PMCSelectorDialogComponent,
    TwoStateEditButtonComponent,
    ClosableListComponent,
    LayerVisibilityDialogComponent,
    FeedbackDialogComponent,
    TableComponent,
    TextFileViewingDialogComponent,
    LayoutPreviewBoxComponent,
    UserIconComponent,
    GroupIconComponent,
    SearchableListComponent,
    ScrollingModule,
    WidgetSelectionDialogComponent,
    WidgetSelectionButtonComponent,
    AddCustomImageComponent,
    ContextImagePickerComponent,
    WalkthroughOverlayComponent,
    WalkthroughInfoButtonComponent,
    WalkthroughTextDirective,
    WalkthroughFeatureDirective,
    WalkthroughOpenDirective
  ],
  providers: [
    /*APICommService, APIDataService*/
  ], // Don't register them so they don't duplicate due to lazy load
})
export class PIXLISECoreModule {}
