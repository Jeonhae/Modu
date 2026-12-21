# Spec Delta

## MODIFIED Requirements

### Requirement: Reflowable Highlighter availability and scope

The annotation panel SHALL provide a Highlighter tool for reflowable text formats: EPUB, MOBI, AZW, AZW3, FB2, and RSS articles. The tool SHALL use the existing `Highlight` button label with title `Highlight text`. CBZ/CBR comics SHALL NOT show a Highlighter, PDF SHALL retain its existing Highlight and Text tools, and Text notes SHALL remain PDF-only.

#### Scenario: Reflowable text exposes Highlighter

- **WHEN** the reader opens a reflowable text format and opens the annotation settings panel
- **THEN** the panel shows the Highlighter tool in Mode alongside Pen and Eraser, Color swatches, Thickness widths, History Undo and Redo, and the `Close annotation settings` control

#### Scenario: Comics omit Highlighter

- **WHEN** the reader opens a CBZ or CBR comic and opens the annotation settings panel
- **THEN** the panel shows no Highlighter tool

#### Scenario: PDF tools remain unchanged

- **WHEN** the reader opens a PDF and opens the annotation settings panel
- **THEN** the panel retains its existing Highlight and Text tools in Mode alongside Pen and Eraser, Color swatches, Thickness widths, History Undo and Redo, Page controls, and the `Close annotation settings` control
