import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPut } from "@/lib/http";
import { ErrorBlock, LoadingBlock, PageShell } from "../nurse/nurse-shared";
import { useErrorText } from "../nurse/nurse-shared-utils";

type Value = number | boolean | null;
type Definition = { type: "int" | "bool"; min?: number; max?: number; default: Value };
type Response = { settings: Record<string, Value>; definitions: Record<string, Definition> };

const KEY = ["organization", "operating-settings"];

/** Organisation operating settings for the owner and group administrators. The server owns the list, ranges and defaults. */
export function OperatingSettingsPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [edits, setEdits] = useState<Record<string, Value>>({});
  const q = useQuery({ queryKey: KEY, queryFn: () => apiGet<Response>("/api/v1/organization/operating-settings"), retry: false });
  const save = useMutation({
    mutationFn: () => apiPut<Response>("/api/v1/organization/operating-settings", { settings: edits }),
    onSuccess: (data) => {
      client.setQueryData(KEY, data);
      setEdits({});
      toast.success(t("operatingSettings.saved"));
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const d = q.data;

  return (
    <PageShell title={t("operatingSettings.title")} subtitle={t("operatingSettings.subtitle")} testId="operating-settings">
      {q.isLoading && <LoadingBlock />}
      {q.isError && <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />}
      {d && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {Object.entries(d.definitions).map(([key, def]) => {
            const value = key in edits ? edits[key]! : d.settings[key]!;
            const id = `setting-${key}`;
            const set = (v: Value) => setEdits((prev) => ({ ...prev, [key]: v }));
            return (
              <Card key={key}>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <label htmlFor={id} className="min-w-0 flex-1">
                    <span className="block font-medium">{t(`operatingSettings.fields.${key}`)}</span>
                    <span className="block text-sm text-muted-foreground">{t(`operatingSettings.help.${key}`)}</span>
                  </label>
                  {def.type === "bool" ? (
                    <input id={id} type="checkbox" className="h-5 w-5" checked={value === true} onChange={(e) => set(e.target.checked)} />
                  ) : (
                    <Input id={id} type="number" inputMode="numeric" className="w-28" min={def.min} max={def.max} step={1} required={def.default !== null} placeholder={t("operatingSettings.noLimit")} value={value === null ? "" : String(value)} onChange={(e) => set(e.target.value === "" ? null : Number(e.target.value))} />
                  )}
                </CardContent>
              </Card>
            );
          })}
          <Button type="submit" className="min-h-11" disabled={!Object.keys(edits).length || save.isPending}>
            {t("operatingSettings.save")}
          </Button>
        </form>
      )}
    </PageShell>
  );
}
