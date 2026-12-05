/**
 * Classic LCD-replica mode — barrel export.
 *
 *   import { ClassicMode } from './ui/classic';
 *   <ClassicMode editor={editor} patchLabel="A000" onRefresh={refresh} />
 *
 * The mode is fully self-contained: importing the barrel pulls in classic.css.
 * Nothing here touches MIDI — all edits flow through the PatchEditor instance.
 */
export { default as ClassicMode, type ClassicModeProps } from './ClassicMode';
export { default as LcdScreen, LcdInverse, LcdSeparator, LcdPatchBand, LcdChevron, type LcdScreenProps, type LcdTabItem } from './LcdScreen';
export {
  PROG_PAGES,
  COMBI_MENU,
  COMBI_PLAY_TABS,
  programFields,
  resolveRule,
  groupsForTab,
  fieldsForTab,
  pageByIndex,
  tabById,
  findFieldLocation,
  collectCoverage,
  type ClassicPage,
  type ClassicTab,
  type FieldGroup,
  type FieldRule,
  type FxSlotId,
  type PseudoKind,
  type ResolvedGroup,
} from './pageMap';
