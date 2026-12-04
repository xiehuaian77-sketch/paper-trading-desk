export interface ChoiceAnswer {
  type: "choice";
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface NoulAnswer {
  type: "noul";
  noul: number;
}

export interface ScoreAnswer {
  type: "score";
  score: number;
  confidence: number;
  legend: Record<string, string>;
  probabilities: Record<string, number>;
}

export type Answer = ChoiceAnswer | NoulAnswer | ScoreAnswer;

export interface JudgeAnswers {
  [questionId: string]: Answer;
}

export function asChoice(answers: JudgeAnswers, id: string): ChoiceAnswer | null {
  const answer = answers[id];
  if (!answer || answer.type !== "choice") return null;
  if (typeof answer.choice !== "string" || !answer.probabilities) return null;
  return answer;
}

export function asNoul(answers: JudgeAnswers, id: string): number | null {
  const answer = answers[id];
  if (!answer || answer.type !== "noul" || typeof answer.noul !== "number") return null;
  return answer.noul;
}

export function asScore(answers: JudgeAnswers, id: string): number | null {
  const answer = answers[id];
  if (!answer || answer.type !== "score" || typeof answer.score !== "number") return null;
  return answer.score;
}

export function probability(answer: ChoiceAnswer, option: string): number | null {
  const value = answer.probabilities[option];
  return typeof value === "number" ? value : null;
}
