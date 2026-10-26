"use client";
import { ArrowLeft, Ban, Download, FileText, MessageSquare, Paperclip, RotateCcw, Send, X, ZoomIn, ZoomOut } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/providers/toast";
import { UserAvatar, VerifiedMark } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/section";
import { ListSkeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/state";
import { useGet, useSend, useInvalidate } from "@/hooks/use-api";
import { api, resolveMediaUrl, uploadFile } from "@/lib/api";
import { compressImage } from "@/lib/image";
import { profileHref } from "@/lib/links";
import { cn, timeAgo, formatTime } from "@/lib/utils";
import type { ConversationDTO, MessageDTO } from "@/types/dto";
import { ReportButton } from "./actions";
import { useMe } from "@/hooks/use-me";

interface ImageViewerProps {
  image: { url: string; name: string } | null;
  onClose: () => void;
}

function ImageViewerModal({ image, onClose }: ImageViewerProps) {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!image) return;
    setScale(1);
    setPosition({ x: 0, y: 0 });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [image, onClose]);

  if (!image) return null;

  const zoomIn = () => setScale((s) => Math.min(s + 0.5, 4));
  const zoomOut = () => setScale((s) => Math.max(s - 0.5, 0.5));
  const resetZoom = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (scale <= 1) return;
    isDragging.current = true;
    dragStart.current = { x: e.clientX - position.x, y: e.clientY - position.y };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging.current) return;
    setPosition({
      x: e.clientX - dragStart.current.x,
      y: e.clientY - dragStart.current.y,
    });
  };

  const handlePointerUp = () => {
    isDragging.current = false;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Image preview"
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <header className="flex h-14 items-center justify-between border-b border-white/10 px-4">
        <span className="max-w-[200px] truncate text-sm font-medium sm:max-w-md">{image.name}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={zoomOut}
            aria-label="Zoom out"
            className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/10 transition-colors"
          >
            <ZoomOut className="h-5 w-5" />
          </button>
          <span className="w-12 text-center text-xs font-mono">{Math.round(scale * 100)}%</span>
          <button
            type="button"
            onClick={zoomIn}
            aria-label="Zoom in"
            className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/10 transition-colors"
          >
            <ZoomIn className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            aria-label="Reset zoom"
            className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/10 transition-colors"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <a
            href={image.url}
            download={image.name}
            target="_blank"
            rel="noreferrer"
            aria-label="Download original"
            className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/10 transition-colors"
          >
            <Download className="h-5 w-5" />
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close image preview"
            className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white/10 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      <div
        className="flex-1 overflow-hidden flex items-center justify-center p-4 touch-none select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => (scale === 1 ? zoomIn() : resetZoom())}
      >
        <img
          src={image.url}
          alt={image.name}
          style={{
            transform: `scale(${scale}) translate(${position.x / scale}px, ${position.y / scale}px)`,
            transition: isDragging.current ? "none" : "transform 0.15s ease-out",
          }}
          className="max-h-[85vh] max-w-[95vw] object-contain rounded-md shadow-2xl cursor-grab active:cursor-grabbing"
          draggable={false}
        />
      </div>
    </div>
  );
}

function ConversationList({ items, active }: { items: ConversationDTO[]; active?: string | null }) {
  return (
    <ul className="divide-y" aria-label="Conversations">
      {items.map((c) => (
        <li key={c.id}>
          <Link href={`/messages?c=${c.id}`} aria-current={active === c.id ? "page" : undefined} className={cn("flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-muted/60", active === c.id && "bg-muted")}>
            <UserAvatar user={c.other} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className={cn("truncate text-sm", c.unread ? "font-extrabold" : "font-bold")}>{c.other.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(c.updatedAt)}</span>
              </span>
              {c.context && <span className="block truncate text-xs font-semibold text-primary">{c.context.title}</span>}
              <span className={cn("block truncate text-sm", c.unread ? "text-foreground" : "text-muted-foreground")}>{c.lastMessage?.body ?? "No messages yet"}</span>
            </span>
            {c.unread > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground" aria-label={`${c.unread} unread`}>{c.unread}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Thread({ id }: { id: string }) {
  const me = useMe().data;
  const toast = useToast();
  const router = useRouter();
  const invalidate = useInvalidate();
  const q = useGet<{ conversation: ConversationDTO; messages: MessageDTO[]; blocked: boolean }>(`/conversations/${id}`, { refetchInterval: 8000, staleTime: 0 });
  const [text, setText] = useState("");
  const [files, setFiles] = useState<{ name: string; url: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [viewingImage, setViewingImage] = useState<{ url: string; name: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Automatically mark unread messages as read upon viewing the conversation
  useEffect(() => {
    if (!id || !q.data?.conversation) return;
    if (q.data.conversation.unread > 0) {
      api("POST", `/conversations/${id}/read`)
        .then(() => {
          void invalidate("/conversations", "/auth/me");
        })
        .catch((err) => {
          console.warn("[KaamSetu:Messages] Failed to mark messages as read:", err);
        });
    }
  }, [id, q.data?.conversation, invalidate]);

  const send = useSend<{ body: string; attachments?: { name: string; url: string }[] }, MessageDTO>("POST", `/conversations/${id}/messages`, {
    invalidate: ["/conversations", "/auth/me"],
    onSuccess: () => {
      setText("");
      setFiles([]);
    },
    onError: (e) => toast({ kind: "error", title: "Message not sent", description: e.message }),
  });
  const count = q.data?.messages.length ?? 0;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [count, id]);
  const attach = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    try {
      const file = f.type.startsWith("image/") ? await compressImage(f) : f;
      const r = await uploadFile(file);
      setFiles((x) => [...x, { name: f.name.slice(0, 80), url: r.url }].slice(0, 3));
    } catch (e) {
      toast({ kind: "error", title: "Couldn't attach file", description: e instanceof Error ? e.message : undefined });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  if (q.isLoading) return <div className="p-4"><ListSkeleton count={3} /></div>;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Conversation not found" />;
  const { conversation: c, messages, blocked } = q.data;
  const submit = () => {
    const body = text.trim();
    if (!body || send.isPending) return;
    send.mutate({ body, attachments: files.length ? files : undefined });
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b px-3 py-3">
        <button onClick={() => router.push("/messages")} className="tap grid place-items-center rounded-xl lg:hidden" aria-label="Back to conversations">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <UserAvatar user={c.other} />
        <div className="min-w-0 flex-1">
          <Link href={profileHref(c.other)} className="flex items-center gap-1 font-bold hover:underline">
            <span className="truncate">{c.other.name}</span>
            {c.other.verified && <VerifiedMark />}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{c.other.headline ?? c.context?.title}</p>
        </div>
        <ReportButton targetType="USER" targetId={c.other.id} label="Report" />
      </header>
      {c.context && (
        <div className="border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          About: <span className="font-semibold text-foreground">{c.context.title}</span>
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4" role="log" aria-live="polite" aria-label="Messages">
        <Notice tone="info">
          Never share OTPs, passwords, bank or UPI details in chat. KaamSetu does not process payments — settle deals offline, and meet in public places.
        </Notice>
        {messages.map((m) => {
          const mine = m.senderId === me?.id;
          return (
            <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm", mine ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md border bg-card")}>
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                {m.attachments?.map((a) => {
                  const isImage = /\.(jpe?g|png|webp|gif)$/i.test(a.url) || /\.(jpe?g|png|webp|gif)$/i.test(a.name);
                  const mediaUrl = resolveMediaUrl(a.url);

                  if (isImage) {
                    return (
                      <div key={a.url} className="mt-2 overflow-hidden rounded-xl border border-black/10 dark:border-white/10">
                        <button
                          type="button"
                          onClick={() => setViewingImage({ url: mediaUrl, name: a.name })}
                          className="group relative block w-full text-left overflow-hidden bg-black/5"
                          aria-label={`Open photo: ${a.name}`}
                        >
                          <img
                            src={mediaUrl}
                            alt={a.name}
                            loading="lazy"
                            className="max-h-60 w-full rounded-lg object-cover transition-transform group-hover:scale-105"
                            onError={(e) => {
                              (e.currentTarget as HTMLElement).style.display = "none";
                              const fallback = e.currentTarget.parentElement?.querySelector(".fallback-link");
                              if (fallback) fallback.classList.remove("hidden");
                            }}
                          />
                          <div className="fallback-link hidden p-2.5">
                            <span className="flex items-center gap-1.5 text-xs font-semibold underline">
                              <Paperclip className="h-3.5 w-3.5" /> {a.name}
                            </span>
                          </div>
                        </button>
                      </div>
                    );
                  }

                  return (
                    <a
                      key={a.url}
                      href={mediaUrl}
                      target="_blank"
                      rel="noreferrer"
                      download={a.name}
                      className={cn(
                        "mt-2 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors",
                        mine
                          ? "border-primary-foreground/30 bg-primary-foreground/15 text-primary-foreground hover:bg-primary-foreground/25"
                          : "border-border bg-muted/60 text-foreground hover:bg-muted"
                      )}
                    >
                      <FileText className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                      <span className="truncate">{a.name}</span>
                      <Download className="ml-auto h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                    </a>
                  );
                })}
                <p className={cn("mt-1 text-[11px]", mine ? "text-primary-foreground/75" : "text-muted-foreground")}>
                  {formatTime(m.createdAt)}
                  {mine && m.read ? " · Seen" : ""}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <ImageViewerModal image={viewingImage} onClose={() => setViewingImage(null)} />
      {blocked ? (
        <div className="flex items-center gap-2 border-t bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          <Ban className="h-4 w-4" aria-hidden /> You can&apos;t send messages in this conversation.
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="border-t p-3"
        >
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {files.map((f) => (
                <Badge key={f.url} tone="neutral" className="gap-1.5">
                  {f.name}
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((y) => y.url !== f.url))}>
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <input ref={fileRef} type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => void attach(e.target.files?.[0])} />
            <Button type="button" variant="ghost" size="icon" aria-label="Attach a photo or PDF" loading={uploading} disabled={files.length >= 3} onClick={() => fileRef.current?.click()}>
              <Paperclip className="h-5 w-5" />
            </Button>
            <label className="sr-only" htmlFor="msg-input">Message</label>
            <textarea
              id="msg-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder="Write a message…"
              className="max-h-32 min-h-11 flex-1 resize-none rounded-xl border bg-card px-3.5 py-2.5 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button type="submit" size="icon" aria-label="Send message" disabled={!text.trim()} loading={send.isPending}>
              <Send className="h-5 w-5" />
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function MessagesView() {
  const sp = useSearchParams();
  const active = sp.get("c");
  const q = useGet<ConversationDTO[]>("/conversations", { refetchInterval: 15000 });
  return (
    <div>
      <h1 className="sr-only">Messages</h1>
      <Card className="grid h-[calc(100dvh-9.5rem)] min-h-[28rem] overflow-hidden lg:h-[calc(100dvh-6rem)] lg:grid-cols-[22rem_1fr]">
        <section aria-label="Conversation list" className={cn("min-h-0 flex-col overflow-y-auto border-r", active ? "hidden lg:flex" : "flex")}>
          <div className="border-b px-4 py-3.5">
            <h2 className="text-lg">Messages</h2>
          </div>
          {q.isLoading ? (
            <div className="p-4"><ListSkeleton count={4} /></div>
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : !q.data?.length ? (
            <EmptyState compact icon={<MessageSquare className="h-7 w-7" />} title="No conversations yet" description="Message a buyer, farmer or expert from their profile or a produce listing." action={{ label: "Find people", href: "/explore" }} />
          ) : (
            <ConversationList items={q.data} active={active} />
          )}
        </section>
        <section aria-label="Conversation" className={cn("min-h-0", active ? "block" : "hidden lg:block")}>
          {active ? <Thread key={active} id={active} /> : <EmptyState icon={<MessageSquare className="h-7 w-7" />} title="Select a conversation" description="Your private messages appear here." />}
        </section>
      </Card>
    </div>
  );
}
