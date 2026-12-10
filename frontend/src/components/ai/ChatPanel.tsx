import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowUp, ChevronDown, Loader2, MessageSquarePlus, MessagesSquare, MoreHorizontal, Square, Trash2 } from "lucide-react";

import {
  ApiError,
  createChat,
  deleteChat,
  listChatMessages,
  listChats,
  sendChatMessage,
  stopChat,
  type Chat,
  type ChatMessage,
  type Segment,
  type Task,
} from "@/api";
import { EffortSelect, ModelPicker, useModelChoice } from "@/components/ai/ModelPicker";
import { SummaryMarkdown } from "@/components/ai/SummaryMarkdown";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

const NEW_CHAT = "new";
const SUGGESTIONS = [
  "What are the key takeaways?",
  "What was decided, and who owns each next step?",
  "Which books, tools or links were mentioned?",
  "What questions were left open?",
];

const errorToast = (fallback: string) => (err: unknown) => toast.error(err instanceof ApiError ? err.message : fallback);

function Steps({ steps }: { steps: string[] }) {
  if (!steps.length) return null;
  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none list-none hover:text-foreground">
        <ChevronDown className="mr-1 inline h-3 w-3 -rotate-90 transition-transform group-open:rotate-0" />
        {steps.length === 1 ? steps[0] : `${steps.length} lookups in the transcript`}
      </summary>
      {steps.length > 1 ? (
        <ul className="mt-1 space-y-0.5 pl-4">
          {steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary px-3.5 py-2 text-sm text-primary-foreground">
      {text}
    </div>
  );
}

function Message({ message, segments, onSeek }: { message: ChatMessage; segments: Segment[]; onSeek: (time: number) => void }) {
  if (message.role === "user") return <UserBubble text={message.text} />;
  return (
    <div className="space-y-2">
      <Steps steps={message.steps} />
      {message.text ? <SummaryMarkdown content={message.text} segments={segments} onSeek={onSeek} /> : null}
    </div>
  );
}

function ChatActions({ chat, onDeleted }: { chat: Chat; onDeleted: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const remove = useMutation({ mutationFn: () => deleteChat(chat.id), onSuccess: onDeleted, onError: errorToast("Delete failed") });
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Chat actions">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleting(true)}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this chat?"
        confirmLabel="Delete"
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

export function ChatPanel({
  task,
  segments,
  selectedId,
  onSelect,
  onSeek,
}: {
  task: Task;
  segments: Segment[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSeek: (time: number) => void;
}) {
  const queryClient = useQueryClient();
  const chats = useQuery({ queryKey: ["chats", task.id], queryFn: () => listChats(task.id) });
  const chat = selectedId === NEW_CHAT ? undefined : (chats.data?.find((c) => c.id === selectedId) ?? chats.data?.[0]);
  const messages = useQuery({
    queryKey: ["chat-messages", chat?.id],
    queryFn: () => listChatMessages(chat!.id),
    enabled: Boolean(chat),
  });

  const models = useModelChoice(chat && { provider: chat.provider, model: chat.model, thinking_level: chat.thinking_level ?? undefined });
  const [choosingModel, setChoosingModel] = useState(false);
  const model = models.model;

  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  // Keeps a finished answer on screen until the history that holds it has loaded.
  const lastDraft = useRef({ chat: "", text: "" });
  if (chat?.busy && chat.draft) lastDraft.current = { chat: chat.id, text: chat.draft };

  const send = useMutation({
    mutationFn: (question: string) => {
      const input = { text: question, ...models.choice! };
      return chat ? sendChatMessage(chat.id, input) : createChat(task.id, input);
    },
    onMutate: () => {
      following.current = true;
      setText("");
      if (textareaRef.current) textareaRef.current.style.height = "";
    },
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: ["ai-recent-models"] });
      queryClient.setQueryData<Chat[]>(["chats", task.id], (prev = []) => [result, ...prev.filter((c) => c.id !== result.id)]);
      if (!chat) onSelect(result.id);
      await queryClient.invalidateQueries({ queryKey: ["chat-messages", result.id] });
    },
    onError: (err, question) => {
      setText((current) => current || question);
      errorToast("Could not send the question")(err);
    },
  });
  const stop = useMutation({ mutationFn: () => stopChat(chat!.id), onError: errorToast("Stop failed") });

  useEffect(() => {
    const onScroll = () => {
      following.current = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!chat?.busy && !messages.isFetching) lastDraft.current = { chat: "", text: "" };
  }, [chat?.busy, messages.isFetching]);

  useEffect(() => {
    if (following.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.data, chat?.draft, chat?.activity, chat?.error, send.isPending]);

  function submit(question = text) {
    const trimmed = question.trim();
    if (!trimmed || !model || chat?.busy || send.isPending) return;
    send.mutate(trimmed);
  }

  if (chats.isLoading || models.isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading…
      </div>
    );
  }
  if (chats.isError) return <p className="py-10 text-center text-sm text-destructive">Failed to load chats.</p>;

  if (!models.models.length && !chats.data?.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-12 text-center">
        <MessagesSquare className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          <Link to="/ai" className="underline">
            Connect an AI provider
          </Link>{" "}
          to ask questions about this transcription.
        </p>
      </div>
    );
  }

  const history = chat ? (messages.data ?? []) : [];
  const settling = chat && !chat.busy && messages.isFetching && lastDraft.current.chat === chat.id ? lastDraft.current.text : "";
  const pending = send.isPending ? send.variables : undefined;
  const empty = !chat && !pending;

  return (
    <div className="flex min-h-[50vh] flex-col">
      {chats.data?.length ? (
        <div className="flex items-center gap-2">
          <Select value={chat?.id ?? ""} onValueChange={onSelect}>
            <SelectTrigger className="min-w-0 flex-1" aria-label="Chat">
              <SelectValue placeholder="New chat" />
            </SelectTrigger>
            <SelectContent>
              {chats.data.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" disabled={!chat} onClick={() => onSelect(NEW_CHAT)}>
            <MessageSquarePlus /> New chat
          </Button>
          {chat ? <ChatActions chat={chat} onDeleted={() => onSelect(null)} /> : null}
        </div>
      ) : null}

      <div className="flex-1 space-y-6 py-6">
        {empty ? (
          <div className="flex flex-col items-center gap-4 py-8 text-center">
            <MessagesSquare className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Ask anything about this recording.</p>
            <div className="flex max-w-xl flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <Button
                  key={suggestion}
                  variant="outline"
                  size="sm"
                  className="h-auto whitespace-normal py-1.5 font-normal"
                  disabled={!model}
                  onClick={() => submit(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        {chat && messages.isLoading ? (
          <div className="flex justify-center py-6 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : null}
        {messages.isError ? <p className="text-center text-sm text-destructive">Failed to load the messages.</p> : null}

        {history.map((message) => (
          <Message key={message.id} message={message} segments={segments} onSeek={onSeek} />
        ))}
        {pending ? <UserBubble text={pending} /> : null}

        {chat?.busy && chat.draft ? <SummaryMarkdown content={chat.draft} segments={segments} onSeek={onSeek} /> : null}
        {settling ? <SummaryMarkdown content={settling} segments={segments} onSeek={onSeek} /> : null}
        {chat?.busy || pending ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span className="min-w-0 truncate">{chat?.busy ? chat.activity : "Sending"}…</span>
          </div>
        ) : null}
        {chat?.error && !chat.busy && !pending ? (
          <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{chat.error}</p>
        ) : null}
        <div ref={endRef} />
      </div>

      <form
        className="sticky bottom-0 -mx-4 bg-background/95 px-4 pb-4 pt-2 backdrop-blur"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="rounded-xl border bg-background shadow-sm focus-within:ring-2 focus-within:ring-ring">
          <Textarea
            ref={textareaRef}
            value={text}
            rows={1}
            maxLength={10_000}
            placeholder={chat ? "Ask a follow-up" : "Ask about this recording"}
            aria-label="Question"
            className="max-h-48 min-h-11 resize-none border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0"
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${e.target.scrollHeight}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <div className="flex min-w-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-w-0 text-muted-foreground"
                disabled={!models.models.length}
                onClick={() => setChoosingModel(true)}
              >
                <span className="truncate">{model?.name ?? "Choose a model"}</span>
                <ChevronDown />
              </Button>
              <EffortSelect
                model={model}
                value={models.choice}
                onChange={models.setChoice}
                className="h-9 w-auto shrink-0 gap-1 border-0 px-3 text-muted-foreground shadow-none hover:bg-accent focus:ring-0 focus:ring-offset-0"
              />
            </div>
            {chat?.busy ? (
              <Button type="button" size="icon" variant="outline" aria-label="Stop" disabled={stop.isPending} onClick={() => stop.mutate()}>
                <Square />
              </Button>
            ) : (
              <Button type="submit" size="icon" aria-label="Send" disabled={!text.trim() || !model || send.isPending}>
                <ArrowUp />
              </Button>
            )}
          </div>
        </div>
      </form>

      <Dialog open={choosingModel} onOpenChange={setChoosingModel}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Model</DialogTitle>
          </DialogHeader>
          <ModelPicker
            models={models.models}
            recent={models.recent}
            value={models.choice}
            onChange={(choice) => {
              models.setChoice(choice);
              setChoosingModel(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
