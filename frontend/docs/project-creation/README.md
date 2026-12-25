# Unified project creation

The **Create project** dialog is the single entry point for the three creative
workflows:

| Creator choice | Stored value | Prompt field | Planning behavior |
| --- | --- | --- | --- |
| Book scene | `scene` | Your scene | Adapts a supplied passage into filmed scenes. |
| Original idea | `idea` | What do you want to create? | Expands the creator’s premise into an original visual story. |
| Narration | `narration` | Narration prompt | Extracts exact spoken wording, creates narration timing, and plans supporting visuals. |

The UI uses creator-facing values (`book_scene` and `original_idea`) so labels,
placeholders, and future controls remain explicit. The database continues to
accept the legacy `scene` and `idea` values, so existing projects and older
open tabs remain compatible. `storedProjectKind()` performs that conversion at
creation time; `creativeProjectKind()` converts either representation back to
the canonical UI value.

## Flow

1. A creator chooses one of the three kinds before entering the prompt.
2. The form swaps the label and placeholder for that kind.
3. Book scenes can import TXT or Markdown. Narration exposes narrator settings;
   book scenes and original ideas do not.
4. Shared output settings (frame shape, quality, speed, and subtitles) are
   saved identically for all three kinds.
5. The project is persisted with the compatible database value. The Story tab,
   planner, render pipeline, and merge/export flow then use the same project
   record without separate creation routes.

## Extension rules

Add a new creator-facing kind to `CREATIVE_PROJECT_KINDS`, map it in
`storedProjectKind()`, and update the database constraint only if it needs a
new stored value. Keep the three shared output settings in the common form;
kind-specific fields belong behind the kind check. Update
`projectKindLabel()` and this table when adding a kind.
