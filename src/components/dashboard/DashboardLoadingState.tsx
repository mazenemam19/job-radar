import { useI18n } from "@/components/i18n/LocaleProvider";

interface DashboardLoadingStateProps {
  rebuilding: boolean;
}

export default function DashboardLoadingState({ rebuilding }: DashboardLoadingStateProps) {
  const { t } = useI18n();
  return (
    <div className="p-12 text-center">
      <div className="mb-4 text-3xl">🔄</div>
      <div className="text-base font-semibold text-accent-soft">
        {rebuilding ? t("dashboard.loading.rebuildingTitle") : t("dashboard.loading.title")}
      </div>
      <div className="mt-2 text-[13px] text-faint">
        {rebuilding ? t("dashboard.loading.rebuildingDetail") : t("dashboard.loading.detail")}
      </div>
    </div>
  );
}
