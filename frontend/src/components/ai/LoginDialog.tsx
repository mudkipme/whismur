import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Copy, ExternalLink, Loader2 } from "lucide-react";

import { ApiError, cancelLogin, getLogin, respondToLogin, type AiLogin, type AiLoginEvent, type AiLoginPrompt } from "@/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

function EventView({ event, latest }: { event: AiLoginEvent; latest: boolean }) {
  switch (event.type) {
    case "auth_url":
      return (
        <div className="space-y-2">
          <Button asChild>
            <a href={event.url} target="_blank" rel="noreferrer">
              <ExternalLink /> Open sign-in page
            </a>
          </Button>
          {event.instructions ? <p className="text-sm text-muted-foreground">{event.instructions}</p> : null}
        </div>
      );
    case "device_code":
      return (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <p>
            Open{" "}
            <a href={event.verification_uri} target="_blank" rel="noreferrer" className="underline">
              {event.verification_uri}
            </a>{" "}
            and enter this code:
          </p>
          <div className="flex items-center gap-2">
            <code className="rounded bg-muted px-3 py-1.5 font-mono text-lg tracking-widest">{event.user_code}</code>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Copy code"
              onClick={() => void navigator.clipboard?.writeText(event.user_code).then(() => toast.success("Code copied"))}
            >
              <Copy />
            </Button>
          </div>
        </div>
      );
    case "info":
      return (
        <div className="space-y-1 text-sm">
          <p className="whitespace-pre-wrap">{event.message}</p>
          {event.links?.map((link) => (
            <a key={link.url} href={link.url} target="_blank" rel="noreferrer" className="block underline">
              {link.label ?? link.url}
            </a>
          ))}
        </div>
      );
    case "progress":
      return (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          {latest ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {event.message}
        </p>
      );
  }
}

function PromptForm({ login, prompt }: { login: AiLogin; prompt: AiLoginPrompt }) {
  const [value, setValue] = useState("");
  const answer = useMutation({
    mutationFn: (text: string) => respondToLogin(login.id, prompt.id, text),
    onError: (err: unknown) => toast.error(err instanceof ApiError ? err.message : "Could not send the answer"),
  });

  if (prompt.type === "select") {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">{prompt.message}</p>
        {prompt.options?.map((option) => (
          <Button
            key={option.id}
            variant="outline"
            className="h-auto w-full flex-col items-start gap-0.5 py-2 text-left"
            disabled={answer.isPending}
            onClick={() => answer.mutate(option.id)}
          >
            <span>{option.label}</span>
            {option.description ? <span className="text-xs font-normal text-muted-foreground">{option.description}</span> : null}
          </Button>
        ))}
      </div>
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    answer.mutate(value);
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <label htmlFor="login-answer" className="block text-sm font-medium">
        {prompt.message}
      </label>
      <div className="flex gap-2">
        <Input
          id="login-answer"
          type={prompt.type === "secret" ? "password" : "text"}
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={prompt.placeholder}
          autoFocus
        />
        <Button type="submit" disabled={answer.isPending}>
          Continue
        </Button>
      </div>
    </form>
  );
}

/** Follows one server-side sign-in, showing its notices and answering its questions. */
export function LoginDialog({
  initial,
  providerName,
  onClose,
}: {
  initial: AiLogin;
  providerName: string;
  onClose: () => void;
}) {
  const { data: login = initial } = useQuery({
    queryKey: ["ai-login", initial.id],
    queryFn: () => getLogin(initial.id),
    initialData: initial,
    staleTime: Infinity,
  });
  const running = login.status === "running";

  function close() {
    if (running) void cancelLogin(login.id).catch(() => undefined);
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect {providerName}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {login.events.map((event, index) => (
            <EventView key={index} event={event} latest={running && !login.prompt && index === login.events.length - 1} />
          ))}
          {login.prompt ? <PromptForm key={login.prompt.id} login={login} prompt={login.prompt} /> : null}
          {running && !login.prompt && login.events.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Starting…
            </p>
          ) : null}
          {login.status === "done" ? (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" /> Connected
            </p>
          ) : null}
          {login.status === "failed" ? <p className="text-sm text-destructive">{login.error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant={running ? "outline" : "default"} onClick={close}>
            {running ? "Cancel" : "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
