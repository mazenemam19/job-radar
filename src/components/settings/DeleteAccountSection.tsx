"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import ModalShell from "@/components/ui/ModalShell";

const CONFIRM_PHRASE = "DELETE";

export default function DeleteAccountSection() {
  const router = useRouter();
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
        setError(json.error || "Account deletion failed without a diagnostic message.");
        setDeleting(false);
        return;
      }

      const supabase = createClient();
      await supabase.auth.signOut();
      router.push("/");
    } catch {
      setError("Network error. Please try again.");
      setDeleting(false);
    }
  }

  return (
    <div className="mb-7 rounded-lg border border-danger/40 bg-danger/10 p-5">
      <h3 className="mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-danger">
        Danger zone
      </h3>
      <p className="mb-3.5 text-[13px] text-muted">
        Permanently delete your profile, settings, salary reports, and tracker history. This
        can&apos;t be undone.
      </p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="cursor-pointer rounded-lg border border-danger/40 bg-transparent px-4 py-2 text-[13px] font-semibold text-danger hover:bg-danger/10"
      >
        Delete my account
      </button>

      {open && (
        <ModalShell
          titleId="delete-account-title"
          title="Delete your account?"
          subtitle="This permanently deletes your profile, settings, salary reports, and tracker history. This can't be undone."
          onClose={close}
        >
          <label htmlFor="delete-confirm" className="mb-1.5 block text-[13px] text-muted">
            Type <strong className="text-ink">{CONFIRM_PHRASE}</strong> to confirm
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
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting || confirmText !== CONFIRM_PHRASE}
              className="cursor-pointer rounded-lg border-0 bg-danger px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleting ? "Deleting..." : "Permanently delete account"}
            </button>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
