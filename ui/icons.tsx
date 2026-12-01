import { Icon, IconFrame } from "@matter/ui";

export const CheckIcon = () => <Icon name="check" />;
export const ReopenIcon = () => (
  <IconFrame>
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
  </IconFrame>
);
export const TrashIcon = () => <Icon name="delete" />;
export const PlusIcon = () => <Icon name="add" />;
export const OpenPdfIcon = () => (
  <IconFrame>
    <path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />
    <path d="M14 2v5a1 1 0 0 0 1 1h5" />
    <path d="M9 15h6" />
    <path d="M12 18v-6" />
  </IconFrame>
);
export const MinusIcon = () => <Icon name="minimize" />;
export const SelectTextIcon = () => (
  <IconFrame>
    <path d="M12 4v16" />
    <path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" />
    <path d="M9 20h6" />
  </IconFrame>
);
export const BoxIcon = () => (
  <IconFrame>
    <path d="M5 3a2 2 0 0 0-2 2" />
    <path d="M19 3a2 2 0 0 1 2 2" />
    <path d="M21 19a2 2 0 0 1-2 2" />
    <path d="M5 21a2 2 0 0 1-2-2" />
    <path d="M9 3h1" />
    <path d="M9 21h1" />
    <path d="M14 3h1" />
    <path d="M14 21h1" />
    <path d="M3 9v1" />
    <path d="M21 9v1" />
    <path d="M3 14v1" />
    <path d="M21 14v1" />
  </IconFrame>
);
export const HandIcon = () => (
  <IconFrame>
    <path d="M17 12H3" />
    <path d="m11 18 6-6-6-6" />
    <path d="M21 5v14" />
  </IconFrame>
);
export const FolderIcon = () => <Icon name="folder" />;
export const LinkIcon = () => <Icon name="link" />;
export const CommentIcon = () => <Icon name="conversation" />;
export const PageIcon = () => <Icon name="file" />;

/** A small dot: the document is with an agent, waiting for it, picked up by
 * one, or handed to one that is gone. */
export const LiveDot = ({ state }: { state: "waiting" | "picked" | "gone" }) => (
  <span className="pdf-live" data-state={state} aria-hidden="true" />
);
