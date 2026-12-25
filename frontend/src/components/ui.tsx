"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type ReactNode,
  type ComponentProps,
} from "react";
import type { CSSProperties } from "react";
import { ImageIcon, ImagePlus, X } from "lucide-react";
import { referenceHandle, referenceMentionParts, referenceMentionQuery } from "@/lib/reference-mentions";
import type { ReferenceImage } from "@/lib/studio-model";

export function Photo({
  src,
  alt,
  className = "",
  onError,
}: {
  src?: string;
  alt: string;
  className?: string;
  onError?: () => void;
}) {
  return <LoadedPhoto key={src ?? ""} src={src} alt={alt} className={className} onError={onError} />;
}

function LoadedPhoto({ src, alt, className, onError }: { src?: string; alt: string; className: string; onError?: () => void }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  if (!src || status === "failed")
    return (
      <div className={`photo-placeholder ${className}`}>
        <ImageIcon size={26} aria-hidden="true" />
        <span>{alt}</span>
      </div>
    );
  // Public reference URLs are dynamic and also consumed by GPU workers.
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Public reference URLs are rendered directly; no proxy credentials or host allowlist required.
    <img
      className={`${className}${status === "loading" ? " media-skeleton" : ""}`}
      src={src}
      alt={alt}
      loading="lazy"
      aria-busy={status === "loading"}
      onLoad={() => setStatus("ready")}
      onError={() => { setStatus("failed"); onError?.(); }}
    />
  );
}

// A poster keeps the skeleton visible even when the browser paints an opaque
// video surface before decoding its first frame. No extra media request needed.
const loadingPoster = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#e4e9dc"/><rect x="240" y="130" width="160" height="100" rx="12" fill="#d2dcc6"/><path d="m260 210 40-45 30 30 20-20 30 35" fill="none" stroke="#b9c8aa" stroke-width="10" stroke-linejoin="round"/></svg>')}`;

export function MediaVideo(props: Omit<ComponentProps<"video">, "src"> & { src?: string }) {
  return <LoadedVideo key={props.src ?? ""} {...props} />;
}

function LoadedVideo({ className = "", poster, onLoadedData, onError, ...props }: ComponentProps<"video">) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  return <video {...props}
    className={`${className}${status === "loading" ? " media-skeleton" : ""}`}
    poster={poster || (status === "loading" ? loadingPoster : undefined)}
    aria-busy={status === "loading"}
    onLoadedData={(event) => { setStatus("ready"); onLoadedData?.(event); }}
    onError={(event) => { setStatus("failed"); onError?.(event); }}
  />;
}

export function Modal({
  title,
  eyebrow,
  children,
  onClose,
  wide = false,
  className = "",
  onDialogReady,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
  // Native <dialog> shown via showModal() renders in the browser's top
  // layer, above every ordinary element regardless of z-index -- including
  // a third-party payment widget's own injected overlay. A caller that needs
  // to yield the top layer temporarily (Korapay's checkout modal) gets the
  // element here rather than Modal exposing a wider imperative API.
  onDialogReady?: (dialog: HTMLDialogElement | null) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    onDialogReady?.(dialog);
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    dialog
      ?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        'input:not([type="file"]), textarea',
      )
      ?.focus();
    return () => {
      dialog?.close();
      onDialogReady?.(null);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? "wide" : ""} ${className}`}
      aria-labelledby="modal-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            onClose();
        }
      }}
    >
      <div className="modal-header">
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <h2 id="modal-title">{title}</h2>
        </div>
        <button
          className="icon-button"
          aria-label="Close dialog"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function getSelectionOffsets(element: HTMLDivElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) {
    return null;
  }

  const selectedRange = selection.getRangeAt(0);
  if (!element.contains(selectedRange.startContainer) || !element.contains(selectedRange.endContainer)) {
    return null;
  }

  const before = selectedRange.cloneRange();
  before.selectNodeContents(element);
  before.setEnd(selectedRange.startContainer, selectedRange.startOffset);
  const start = before.toString().length;
  before.setEnd(selectedRange.endContainer, selectedRange.endOffset);
  return { start, end: before.toString().length };
}

function restoreSelectionOffsets(element: HTMLDivElement, start: number, end = start) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let remaining = 0;
  let startPoint: [Node, number] | null = null;
  let endPoint: [Node, number] | null = null;
  let node = walker.nextNode();

  while (node) {
    const length = node.textContent?.length ?? 0;
    if (!startPoint && start <= remaining + length) startPoint = [node, start - remaining];
    if (end <= remaining + length) {
      endPoint = [node, end - remaining];
      break;
    }
    remaining += length;
    node = walker.nextNode();
  }

  if (!startPoint || !endPoint) {
    element.focus();
    return;
  }

  const range = document.createRange();
  range.setStart(...startPoint);
  range.setEnd(...endPoint);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

export function Mentions({
  text,
  onMention,
  onMissingMention,
  references = [],
  loading = false,
}: {
  text: string;
  onMention: (name: string) => void;
  onMissingMention?: (name: string) => void;
  references?: ReferenceImage[];
  loading?: boolean;
}) {
  return (
    <>
      {referenceMentionParts(text, references).map(({text: part, mention, reference}, i) =>
        mention && (!loading || reference) ? (
          <button
            key={i}
            className={`mention-inline${reference ? "" : " mention-inline-missing"}`}
            title={reference ? `View reference: ${reference.name}` : `${part} has no matching project image. Edit the brief or add an image. Put literal text in quotation marks.`}
            aria-label={reference ? `View reference: ${reference.name}` : `Fix unresolved reference ${part}`}
            onClick={() => reference ? onMention(reference.name) : (onMissingMention ?? onMention)(part.slice(1))}
          >
            {part}
          </button>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export function MentionEditor({
  text,
  references,
  onChange,
  editorRef,
  onAddReference,
}: {
  text: string;
  references: ReferenceImage[];
  onChange: (value: string) => void;
  editorRef: RefObject<HTMLDivElement | null>;
  onAddReference?: () => void;
}) {
  const historyRef = useRef({ entries: [text], index: 0 });
  const lastCommittedTextRef = useRef(text);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const [mentionQuery, setMentionQuery] = useState<{
    start: number;
    end: number;
    value: string;
  } | null>(null);
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const suggestions = mentionQuery
    ? references
        .filter((reference) =>
          [reference.name, referenceHandle(reference)].some(name => name.toLocaleLowerCase().startsWith(mentionQuery.value.toLocaleLowerCase())),
        )
    : [];

  function updateMentionQuery(nextText: string, caret: number) {
    setMentionQuery(referenceMentionQuery(nextText, caret, references));
    setActiveSuggestion(0);
  }

  useLayoutEffect(() => {
    const editor = editorRef.current;
    const referenceKey = JSON.stringify(references.map(({id, name, slug, url}) => [id, name, slug, url]));
    if (!editor || (editor.dataset.mentionValue === text && editor.dataset.mentionReferences === referenceKey)) return;
    // The library can finish loading after the modal opens. Repaint resolved
    // mentions without changing the text or losing the current selection.
    if (editor.dataset.mentionValue === text && document.activeElement === editor && !pendingSelectionRef.current)
      pendingSelectionRef.current = getSelectionOffsets(editor);

    if (lastCommittedTextRef.current !== text) {
      historyRef.current = { entries: [text], index: 0 };
      lastCommittedTextRef.current = text;
    }

    const fragment = document.createDocumentFragment();

    referenceMentionParts(text, references).forEach(({text: part, mention: isMention, reference}) => {
      if (!isMention) {
        fragment.append(document.createTextNode(part));
        return;
      }

      const mention = document.createElement("span");
      mention.className = `mention-mark ${reference ? "mention-mark-found" : "mention-mark-missing"}`;

      if (reference) {
        const thumbnail = document.createElement("span");
        thumbnail.className = "mention-mark-thumb";
        thumbnail.setAttribute("aria-hidden", "true");

        const image = document.createElement("img");
        image.src = reference.url;
        image.alt = "";
        image.loading = "lazy";
        image.draggable = false;
        thumbnail.append(image);
        mention.append(thumbnail);
      }

      mention.append(document.createTextNode(part));
      fragment.append(mention);
    });

    editor.replaceChildren(fragment);
    editor.dataset.mentionValue = text;
    editor.dataset.mentionReferences = referenceKey;
    const selection = pendingSelectionRef.current;
    if (selection) {
      restoreSelectionOffsets(editor, selection.start, selection.end);
      pendingSelectionRef.current = null;
    }
  }, [editorRef, references, text]);

  function commit(nextText: string, selectionStart: number, selectionEnd = selectionStart) {
    if (nextText === text) {
      pendingSelectionRef.current = { start: selectionStart, end: selectionEnd };
      return;
    }

    const history = historyRef.current;
    history.entries = [...history.entries.slice(0, history.index + 1), nextText];
    history.index = history.entries.length - 1;
    lastCommittedTextRef.current = nextText;
    pendingSelectionRef.current = { start: selectionStart, end: selectionEnd };
    updateMentionQuery(nextText, selectionEnd);
    onChange(nextText);
  }

  function replaceSelection(replacement: string) {
    const editor = editorRef.current;
    if (!editor) return;
    const selection = getSelectionOffsets(editor);
    if (!selection) return;
    const nextText = `${text.slice(0, selection.start)}${replacement}${text.slice(selection.end)}`;
    const caret = selection.start + replacement.length;
    commit(nextText, caret);
  }

  function pastePlainText(event: ReactClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    replaceSelection(event.clipboardData.getData("text/plain"));
  }

  function handleBeforeInput(event: FormEvent<HTMLDivElement>) {
    const input = event.nativeEvent as InputEvent;
    const editor = event.currentTarget;
    const selection = getSelectionOffsets(editor);
    if (!selection) return;

    const selectedText = text.slice(selection.start, selection.end);
    const replace = (value: string) => {
      event.preventDefault();
      replaceSelection(value);
    };

    switch (input.inputType) {
      case "insertText":
      case "insertCompositionText":
        replace(input.data ?? "");
        break;
      case "insertLineBreak":
      case "insertParagraph":
        replace("\n");
        break;
      case "deleteContentBackward":
        event.preventDefault();
        if (selection.start !== selection.end) replaceSelection("");
        else if (selection.start > 0) {
          const start = selection.start - 1;
          commit(`${text.slice(0, start)}${text.slice(selection.end)}`, start);
        }
        break;
      case "deleteContentForward":
        event.preventDefault();
        if (selection.start !== selection.end) replaceSelection("");
        else if (selection.end < text.length) {
          commit(`${text.slice(0, selection.start)}${text.slice(selection.end + 1)}`, selection.start);
        }
        break;
      case "deleteByCut":
        event.preventDefault();
        if (selectedText) replaceSelection("");
        break;
      case "historyUndo": {
        event.preventDefault();
        const history = historyRef.current;
        if (history.index === 0) break;
        history.index -= 1;
        const nextText = history.entries[history.index];
        lastCommittedTextRef.current = nextText;
        pendingSelectionRef.current = { start: Math.min(selection.start, nextText.length), end: Math.min(selection.start, nextText.length) };
        onChange(nextText);
        break;
      }
      case "historyRedo": {
        event.preventDefault();
        const history = historyRef.current;
        if (history.index >= history.entries.length - 1) break;
        history.index += 1;
        const nextText = history.entries[history.index];
        lastCommittedTextRef.current = nextText;
        pendingSelectionRef.current = { start: Math.min(selection.start, nextText.length), end: Math.min(selection.start, nextText.length) };
        onChange(nextText);
        break;
      }
    }
  }

  function syncNativeInput(event: FormEvent<HTMLDivElement>) {
    const editor = event.currentTarget;
    const nextText = editor.textContent ?? "";
    if (nextText === text) return;

    const selection = getSelectionOffsets(editor);
    const caret = selection?.end ?? nextText.length;
    const history = historyRef.current;
    history.entries = [...history.entries.slice(0, history.index + 1), nextText];
    history.index = history.entries.length - 1;
    lastCommittedTextRef.current = nextText;
    pendingSelectionRef.current = { start: caret, end: caret };
    updateMentionQuery(nextText, caret);
    onChange(nextText);
  }

  function insertSuggestion(reference: ReferenceImage) {
    if (!mentionQuery) return;
    const suffix = text.slice(mentionQuery.end);
    const spaceAfter = suffix
      ? (/^[\s.,;:!?)]/.test(suffix) ? "" : " ")
      : " ";
    const replacement = `@${referenceHandle(reference)}${spaceAfter}`;
    const nextText = `${text.slice(0, mentionQuery.start)}${replacement}${suffix}`;
    const caret = mentionQuery.start + replacement.length;
    setMentionQuery(null);
    commit(nextText, caret);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!suggestions.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveSuggestion((current) => (current + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveSuggestion((current) => (current + suggestions.length - 1) % suggestions.length);
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      insertSuggestion(suggestions[activeSuggestion]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setMentionQuery(null);
    }
  }

  return (
    <div className="mention-editor-shell">
      <div
        ref={editorRef}
        id="clip-description"
        className="mention-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-label="Readable clip description"
        aria-multiline="true"
        aria-autocomplete="list"
        aria-controls={suggestions.length ? "reference-autocomplete" : undefined}
        onBeforeInput={handleBeforeInput}
        onInput={syncNativeInput}
        onKeyDown={handleKeyDown}
        onPaste={pastePlainText}
      />
      {suggestions.length > 0 && (
        <div id="reference-autocomplete" className="mention-autocomplete" role="listbox" aria-label="Reference suggestions">
          {suggestions.map((reference, index) => (
            <button
              key={reference.id}
              type="button"
              role="option"
              aria-selected={index === activeSuggestion}
              className={index === activeSuggestion ? "active" : ""}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insertSuggestion(reference)}
            >
              <Photo src={reference.url} alt="" />
              <span>{reference.name}</span>
            </button>
          ))}
          {onAddReference && (
            <div className="mention-autocomplete-footer">
              <button type="button" className="mention-add-reference" onMouseDown={(event) => event.preventDefault()} onClick={onAddReference}>
                <ImagePlus size={15} aria-hidden="true" />
                <span>Add reference to project</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Status text with a gentle ripple across its letters; screen readers get the plain sentence. */
export function WavyText({ text }: { text: string }) {
  let index = 0;
  return (
    <span className="wavy-text">
      <span className="wavy-text-reader">{text}</span>
      <span aria-hidden="true">
        {text.split(" ").map((word, wordIndex) => (
          <span key={wordIndex} className="wavy-text-word">
            {Array.from(word).map((letter, letterIndex) => (
              <span key={letterIndex} style={{ "--wave-index": index++ } as CSSProperties}>{letter}</span>
            ))}
          </span>
        )).flatMap((word, i) => (i ? [" ", word] : [word]))}
      </span>
    </span>
  );
}
