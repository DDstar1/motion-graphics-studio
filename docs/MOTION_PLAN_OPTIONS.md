# Render options are inputs to scene planning

Music/effects and generated animated backgrounds now live in the setup panel before its create/update-plan action. There is one set of controls. Scene review keeps the final render action.

The prepare endpoint passes both booleans to the director for generated narration, uploaded narration and duration-only projects. The director's JSON input and system guidance explain the selected options. With backgrounds off, planning uses still imagery, code-driven motion graphics and image pan/zoom; it does not rely on generated video clips. The approved plan is normalized to `animate: false` and `animationPrompt: null` for every scene. Backgrounds on allows selective use rather than requiring every scene to become video. Music off does not disable approved voice-over; it prevents planning around music or sound-effect cues.

The server adds a `renderOptions` snapshot to the saved `creative_plan` JSON after parsing the AI's strict plan output. This is application metadata, not a field the AI chooses. No database migration is needed. Keeping the snapshot with the plan prevents render-cache lifecycle changes from losing the approved choices.

Changing a choice marks the plan stale. The UI requires an explicit plan update before rendering, and reverting the choice restores the approved state. The render endpoint also rejects mismatches against a saved snapshot with HTTP 409 / `PLAN_SETTINGS_CHANGED`, before billing, claiming work or submitting a worker job.

Legacy plans without a snapshot remain usable on load. Explicitly changing their options requires a plan update in the UI; that update adds the new snapshot. The director's existing narration manifest is reused when the script and selected recording are unchanged. The client preserves an unchanged saved legacy voice ID for this operation, rather than silently upgrading the recording to the new default model. Explicit voice/script changes continue through normal narration generation.

Animation availability is checked before planning begins, so a confirmed insufficient fal balance rejects that option before narration generation or transcription. Unknown balance still follows the existing allow-unknown policy. The existing render-time check remains.

Validation: production build, targeted ESLint, **39 targeted Node tests** and **34 desktop/mobile browser checks** passed. Tests cover actual director input under mocked AI responses, animation constraints, uploaded and cached narration, a mismatched direct render request being rejected without a charge, early control placement, replan/revert/reload behavior, and legacy recording preservation. Tests did not purchase AI generation or renders; deployment is not verified by these checks.
