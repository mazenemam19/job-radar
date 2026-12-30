import { useI18n } from "@/components/i18n/LocaleProvider";

interface DashboardErrorStateProps {
  error: string;
  onRetry: () => void;
}

export default function DashboardErrorState({ error, onRetry }: DashboardErrorStateProps) {
  const { t } = useI18n();
  const message = error === "common.networkErrorRetry" ? t("common.networkErrorRetry") : error;
  return (
    <div className="p-12 text-center">
      <div className="mb-3 text-3xl">⚠️</div>
      <div className="mb-4 text-[15px] text-danger">{message}</div>
      <button
        onClick={onRetry}
        className="rounded-lg border-none bg-accent px-6 py-2.5 text-sm text-white cursor-pointer"
      >
        {t("dashboard.error.retry")}
      </button>
    </div>
  );
}
