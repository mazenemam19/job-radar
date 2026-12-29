"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import ModalShell from "@/components/ui/ModalShell";
import { useI18n } from "@/components/i18n/LocaleProvider";

const CONFIRM_PHRASE = "DELETE";

export default function DeleteAccountSection() {
  const router = useRouter();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (deleting) return;
    setOpen(false);
    setConfirmText("");
    setError(null);
  }

  async function handleDelete() {
    setDeleting(true);
    setError(null);

    try {
      const res = await fetch("/api/account", { method: "DELETE" });
      const json = await res.json();

      if (!json.ok) {
        setError(json.error || t("settings.delete.errorFallback"));
        setDeleting(false);
        return;
      }

      const supabase = createClient();
      await supabase.auth.signOut();
      router.push("/");
    } catch {
      setError(t("common.networkErrorRetry"));
      setDeleting(false);
    }
  }

  return (
    <div className="mb-7 rounded-lg border border-danger/40 bg-danger/10 p-5">
      <h3 className="mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-danger">
        {t("settings.delete.title")}
      </h3>
      <p className="mb-3.5 text-[13px] text-muted">{t("settings.delete.description")}</p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="cursor-pointer rounded-lg border border-danger/40 bg-transparent px-4 py-2 text-[13px] font-semibold text-danger hover:bg-danger/10"
      >
        {t("settings.delete.button")}
      </button>

      {open && (
        <ModalShell
          titleId="delete-account-title"
          title={t("settings.delete.modalTitle")}
          subtitle={t("settings.delete.modalSubtitle")}
          onClose={close}
        >
          <label htmlFor="delete-confirm" className="mb-1.5 block text-[13px] text-muted">
            {t("settings.delete.confirmLabel", { phrase: CONFIRM_PHRASE })}
          </label>
          <input
            id="delete-confirm"
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder={CONFIRM_PHRASE}
            autoComplete="off"
            className="mb-3 w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
          />

          {error && <div className="mb-3 text-[13px] text-danger">{error}</div>}

          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={close}
              disabled={deleting}
              className="cursor-pointer rounded-lg border border-line bg-transparent px-4 py-2.5 text-sm text-muted disabled:cursor-not-allowed"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting || confirmText !== CONFIRM_PHRASE}
              className="cursor-pointer rounded-lg border-0 bg-danger px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleting ? t("settings.delete.deleting") : t("settings.delete.confirmButton")}
            </button>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
