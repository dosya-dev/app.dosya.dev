import { SurveyCard } from './survey-card';
import { useSurvey } from './use-survey';

/** Mounted once in the dashboard layout; renders the survey card when the hook says it is time. */
export function SurveyHost() {
  const { survey, onAnswer, onSkip, onClose } = useSurvey();
  if (!survey) return null;
  return <SurveyCard key={survey.id} survey={survey} onAnswer={onAnswer} onSkip={onSkip} onClose={onClose} />;
}
