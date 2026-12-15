import type { MessageAuthor } from "@designpod/contracts";
import { accountDisplay } from "@designpod/core";
import { useState } from "react";

const AVATAR_SIZE_CLASSES = {
  xs: "size-4 text-[9px]",
  sm: "size-5 text-[10px]",
} as const;

/** Circular user avatar with initial fallback; fails over cleanly if an image URL errors. */
export function UserAvatar({
  author,
  size = "sm",
  className = "",
}: {
  author: Pick<MessageAuthor, "name" | "image">;
  size?: keyof typeof AVATAR_SIZE_CLASSES;
  className?: string;
}) {
  const display = accountDisplay({ name: author.name, image: author.image ?? null }, author.name);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const showImage = Boolean(display.image && failedImage !== display.image);
  return (
    <span
      aria-hidden="true"
      data-initial={showImage ? undefined : display.initial}
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-muted font-medium text-foreground ${
        showImage ? "" : "before:leading-none before:content-[attr(data-initial)]"
      } ${AVATAR_SIZE_CLASSES[size]} ${className}`}
    >
      {showImage && display.image ? (
        <img
          src={display.image}
          alt=""
          className="size-full object-cover"
          onError={() => setFailedImage(display.image)}
        />
      ) : null}
    </span>
  );
}

/** Right-aligned user sender header with display name and circular avatar above a message bubble. */
export function UserAuthorBadge({ author }: { author: MessageAuthor }) {
  const display = accountDisplay({ name: author.name, image: author.image ?? null }, author.name);
  return (
    <div
      data-testid="user-author-badge"
      className="mb-1.5 flex items-center justify-end gap-1.5"
      dir="auto"
    >
      <span className="text-body-sm font-semibold tracking-tight text-muted-foreground">
        {display.label}
      </span>
      <UserAvatar author={author} size="sm" />
    </div>
  );
}
