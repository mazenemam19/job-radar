import { commonEn, commonDe } from "./common";
import { dashboardEn, dashboardDe } from "./dashboard";
import { trackerEn, trackerDe } from "./tracker";
import { salaryEn, salaryDe } from "./salary";
import { pipelineEn, pipelineDe } from "./pipeline";
import { onboardingEn, onboardingDe } from "./onboarding";
import { submitEn, submitDe } from "./submit";
import { settingsEn, settingsDe } from "./settings";
import { searchProfileEn, searchProfileDe } from "./search-profile";
import { accountEn, accountDe } from "./account";

export const enMessages = {
  ...commonEn,
  ...dashboardEn,
  ...trackerEn,
  ...salaryEn,
  ...pipelineEn,
  ...onboardingEn,
  ...submitEn,
  ...settingsEn,
  ...searchProfileEn,
  ...accountEn,
};

export type MessageKey = keyof typeof enMessages;
export type Messages = Record<MessageKey, string>;

export const deMessages: Messages = {
  ...commonDe,
  ...dashboardDe,
  ...trackerDe,
  ...salaryDe,
  ...pipelineDe,
  ...onboardingDe,
  ...submitDe,
  ...settingsDe,
  ...searchProfileDe,
  ...accountDe,
};
