# Spec Delta

## MODIFIED Requirements

### Requirement: Primary-pointer drawing only
Only the primary pointer button (button 0) SHALL draw. Right-click, pen barrel buttons, or long-press context menus SHALL not create strokes. The drawing surface SHALL suppress context menus and text selection while drawing mode is active. In external reflow mode, a pen pointer accepted and normalized to `isPrimary: true` by the reflow pointer router SHALL satisfy the downstream primary-pointer check for drawing and erasing; comic/fixed-layout input and direct/fallback pointer input retain the existing `isPrimary` primary-pointer guard.

#### Scenario: Secondary input does not draw
- **WHEN** drawing mode is active and the user right-clicks, presses a pen barrel button, or long-presses on the page
- **THEN** no ink stroke is created and no context menu or text selection appears from that input
