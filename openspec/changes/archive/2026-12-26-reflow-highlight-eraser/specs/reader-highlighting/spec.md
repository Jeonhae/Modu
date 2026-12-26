# Spec Delta

## ADDED Requirements

### Requirement: Highlight editing flows remain unchanged outside Eraser cleanup
Highlight popover, NoteEditor, and Annotations panel flows SHALL keep their existing editing and confirmation behavior. Eraser cleanup SHALL only close a popover or note editor targeting an erased annotation without clearing the current selection; non-Eraser deletion SHALL keep single-target behavior without duplicate sweeping. No annotation schema or sync protocol SHALL change.

#### Scenario: Non-Eraser highlight deletion is unchanged
- **WHEN** a user deletes a highlight through HighlightPopover or the Annotations panel without the Eraser
- **THEN** the existing confirmation and single-target deletion flow is used and unrelated duplicate records are not swept

#### Scenario: Eraser closes the matching open highlight UI
- **WHEN** the Eraser removes the annotation currently targeted by the open highlight popover or note editor
- **THEN** the matching UI closes, its unsaved draft is discarded, the current selection is preserved, and reopening it later cannot revive the erased annotation because the store record is gone

#### Scenario: Eraser does not dismiss unrelated highlight UI
- **WHEN** a highlight popover or note editor targets a different annotation, or a new-highlight editor has no bound existing annotation, while the Eraser removes another annotation
- **THEN** that unrelated UI and draft stay open
