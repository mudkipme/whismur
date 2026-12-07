import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Cpu, KeyRound, Loader2, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2, Unplug } from "lucide-react";

import {
  addCustomProvider,
  ApiError,
  createTemplate,
  deleteTemplate,
  disconnectProvider,
  listAiProviders,
  listTemplates,
  refreshProviderModels,
  removeCustomProvider,
  setProviderLocal,
  startLogin,
  updateTemplate,
  type AiAuthType,
  type AiLogin,
  type AiProvider,
  type SummaryTemplate,
} from "@/api";
import { LoginDialog } from "@/components/ai/LoginDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";

const errorToast = (fallback: string) => (err: unknown) => toast.error(err instanceof ApiError ? err.message : fallback);

function useInvalidateProviders() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
    queryClient.invalidateQueries({ queryKey: ["ai-models"] });
  };
}

function statusText(provider: AiProvider): string {
  const parts: string[] = [];
  if (provider.configured?.stored) parts.push(provider.configured.type === "oauth" ? "Signed in" : "API key saved");
  else if (provider.configured && !provider.base_url) parts.push(`Using ${provider.configured.source ?? "environment"}`);
  parts.push(`${provider.model_count} model${provider.model_count === 1 ? "" : "s"}`);
  if (provider.base_url) parts.push(provider.base_url);
  return parts.join(" · ");
}

function ProviderRow({ provider, onLogin }: { provider: AiProvider; onLogin: (provider: AiProvider, type: AiAuthType) => void }) {
  const invalidate = useInvalidateProviders();
  const [removing, setRemoving] = useState(false);
  const disconnect = useMutation({
    mutationFn: () => disconnectProvider(provider.id),
    onSuccess: invalidate,
    onError: errorToast("Disconnect failed"),
  });
  const refresh = useMutation({
    mutationFn: () => refreshProviderModels(provider.id),
    onSuccess: invalidate,
    onError: errorToast("Refresh failed"),
  });
  const remove = useMutation({
    mutationFn: () => removeCustomProvider(provider.id),
    onSuccess: invalidate,
    onError: errorToast("Remove failed"),
  });
  const setLocal = useMutation({
    mutationFn: (local: boolean) => setProviderLocal(provider.id, local),
    onSuccess: invalidate,
    onError: errorToast("Update failed"),
  });

  const custom = provider.base_url !== null;
  const connectable = provider.methods.length > 0;
  const hasMenu = custom || provider.configured?.stored;

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{provider.name}</div>
        <div className="truncate text-xs text-muted-foreground">{statusText(provider)}</div>
      </div>

      {!provider.configured && connectable ? (
        provider.methods.length === 1 ? (
          <Button size="sm" variant="outline" onClick={() => onLogin(provider, provider.methods[0]!.type)}>
            Connect
          </Button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">
                Connect
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {provider.methods.map((method) => (
                <DropdownMenuItem key={method.type} onSelect={() => onLogin(provider, method.type)}>
                  {method.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      ) : null}

      {hasMenu ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`${provider.name} actions`}>
              {refresh.isPending || disconnect.isPending ? <Loader2 className="animate-spin" /> : <MoreHorizontal />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {custom ? (
              <>
                <DropdownMenuItem onSelect={() => refresh.mutate()}>
                  <RefreshCw /> Refresh models
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onLogin(provider, "api_key")}>
                  <KeyRound /> Change API key
                </DropdownMenuItem>
                <DropdownMenuCheckboxItem checked={provider.local} onCheckedChange={(checked) => setLocal.mutate(checked)}>
                  <Cpu /> Local LLM
                </DropdownMenuCheckboxItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setRemoving(true)}>
                  <Trash2 /> Remove
                </DropdownMenuItem>
              </>
            ) : (
              <DropdownMenuItem onSelect={() => disconnect.mutate()}>
                <Unplug /> Disconnect
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove ${provider.name}?`}
        description="Summaries already written stay; new ones can no longer use this endpoint."
        confirmLabel="Remove"
        onConfirm={() => remove.mutate()}
      />
    </li>
  );
}

function AddEndpointDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const invalidate = useInvalidateProviders();
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [local, setLocal] = useState(false);
  const add = useMutation({
    mutationFn: () => addCustomProvider({ name, base_url: baseUrl, api_key: apiKey, local }),
    onSuccess: () => {
      invalidate();
      onOpenChange(false);
    },
    onError: errorToast("Could not add the endpoint"),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    add.mutate();
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Add an OpenAI-compatible endpoint</DialogTitle>
            <DialogDescription>For Ollama, vLLM, LM Studio, llama.cpp and similar servers. Models are listed from the endpoint.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="endpoint-name">Name</Label>
            <Input id="endpoint-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ollama" autoFocus />
          </div>
          <div className="space-y-2">
            <Label htmlFor="endpoint-url">Base URL</Label>
            <Input id="endpoint-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://localhost:11434/v1" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="endpoint-key">API key</Label>
            <Input id="endpoint-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Optional" />
          </div>
          <div className="space-y-1">
            <Label className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-primary" checked={local} onChange={(e) => setLocal(e.target.checked)} />
              Local LLM
            </Label>
            <p className="text-xs text-muted-foreground">Takes turns with transcriptions on this GPU, unloading the transcription model first.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || !baseUrl.trim() || add.isPending}>
              {add.isPending ? <Loader2 className="animate-spin" /> : null}
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProvidersTab() {
  const { data = [], isLoading, isError } = useQuery({ queryKey: ["ai-providers"], queryFn: listAiProviders });
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [login, setLogin] = useState<{ login: AiLogin; name: string } | null>(null);
  const start = useMutation({
    mutationFn: ({ provider, type }: { provider: AiProvider; type: AiAuthType }) => startLogin(provider.id, type),
    onSuccess: (started, { provider }) => setLogin({ login: started, name: provider.name }),
    onError: errorToast("Could not start sign-in"),
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading providers…
      </div>
    );
  }
  if (isError) return <p className="py-10 text-center text-sm text-destructive">Failed to load providers.</p>;

  const needle = query.trim().toLowerCase();
  const matches = data.filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.id.includes(needle));
  const connected = matches.filter((p) => p.configured);
  const others = matches.filter((p) => !p.configured);
  const onLogin = (provider: AiProvider, type: AiAuthType) => start.mutate({ provider, type });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search providers" aria-label="Search providers" className="pl-8" />
        </div>
        <Button variant="outline" onClick={() => setAdding(true)}>
          <Plus /> Add endpoint
        </Button>
      </div>

      {[
        { title: "Connected", items: connected },
        { title: "Available", items: others },
      ].map(({ title, items }) =>
        items.length ? (
          <section key={title} className="space-y-2">
            <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
            <ul className="divide-y rounded-lg border">
              {items.map((provider) => (
                <ProviderRow key={provider.id} provider={provider} onLogin={onLogin} />
              ))}
            </ul>
          </section>
        ) : null,
      )}
      {!matches.length ? <p className="py-6 text-center text-sm text-muted-foreground">No providers match “{query.trim()}”.</p> : null}

      {adding ? <AddEndpointDialog onOpenChange={setAdding} /> : null}
      {login ? <LoginDialog initial={login.login} providerName={login.name} onClose={() => setLogin(null)} /> : null}
    </div>
  );
}

function TemplateDialog({
  template,
  onOpenChange,
}: {
  template: { id?: string; name: string; prompt: string };
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(template.name);
  const [prompt, setPrompt] = useState(template.prompt);
  const save = useMutation({
    mutationFn: () => (template.id ? updateTemplate(template.id, { name, prompt }) : createTemplate({ name, prompt })),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai-templates"] });
      onOpenChange(false);
    },
    onError: errorToast("Could not save the template"),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{template.id ? "Edit template" : "New template"}</DialogTitle>
            <DialogDescription>
              Tell the model what to write. It reads the whole transcript first and answers in Markdown, in the transcript’s language
              unless you ask for another.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="template-name">Name</Label>
            <Input id="template-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />
          </div>
          <div className="space-y-2">
            <Label htmlFor="template-prompt">Prompt</Label>
            <Textarea id="template-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={14} className="font-mono text-xs" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || !prompt.trim() || save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TemplatesTab() {
  const queryClient = useQueryClient();
  const { data = [], isLoading } = useQuery({ queryKey: ["ai-templates"], queryFn: listTemplates });
  const [editing, setEditing] = useState<{ id?: string; name: string; prompt: string } | null>(null);
  const [deleting, setDeleting] = useState<SummaryTemplate | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => deleteTemplate(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ai-templates"] }),
    onError: errorToast("Delete failed"),
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading templates…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button variant="outline" onClick={() => setEditing({ name: "", prompt: "" })}>
          <Plus /> New template
        </Button>
      </div>
      <ul className="divide-y rounded-lg border">
        {data.map((template) => (
          <li key={template.id} className="flex items-start gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-medium">{template.name}</div>
              <p className="line-clamp-2 text-xs text-muted-foreground">{template.prompt.replace(/[#*`]/g, "").replace(/\s+/g, " ")}</p>
            </div>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`${template.name} actions`}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {template.builtin ? null : (
                  <DropdownMenuItem onSelect={() => setEditing(template)}>
                    <Pencil /> Edit
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setEditing({ name: `${template.name} (copy)`, prompt: template.prompt })}>
                  <Copy /> Duplicate
                </DropdownMenuItem>
                {template.builtin ? null : (
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleting(template)}>
                    <Trash2 /> Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      {editing ? <TemplateDialog template={editing} onOpenChange={(open) => (open ? undefined : setEditing(null))} /> : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        title={`Delete “${deleting?.name}”?`}
        confirmLabel="Delete"
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}

export default function AiPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "templates" ? "templates" : "providers";
  useDocumentTitle("AI");

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">AI</h1>
      <Tabs value={tab} onValueChange={(value) => setParams(value === "providers" ? {} : { tab: value }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="providers">Providers</TabsTrigger>
          <TabsTrigger value="templates">Templates</TabsTrigger>
        </TabsList>
        <TabsContent value="providers" className="mt-4">
          <ProvidersTab />
        </TabsContent>
        <TabsContent value="templates" className="mt-4">
          <TemplatesTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
