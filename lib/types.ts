export type LearningCycle = 'educacao_infantil' | 'primeiro_ano';

export interface ChildProfile {
  id: string;
  name: string;
  avatarId: string;
  avatarCustomUrl?: string;
  ageGroup: string; // e.g. 'Educação Infantil (4 a 5 anos)' | '1º Ano Fundamental (6 a 7 anos)'
  cycleOrigin?: LearningCycle;
  cycleStage?: LearningCycle;
  primeiroAnoUnlocked?: boolean;
  primeiroAnoUnlockedAt?: string;
  createdAt: string;
}

export type PhaseStatus = 'completed' | 'current' | 'locked';

export interface Phase {
  id: string;
  number: number;
  levelId: number;
  title: string;
  letter: string;
  icon: string;
  starsEarned: number; // 0 to 3
  status: PhaseStatus;
  description: string;
  bnccTag: string;
}

export interface LevelInfo {
  id: number;
  name: string;
  subtitle: string;
  badge: string;
  accentColor: string;
  cycle?: LearningCycle;
  phases: Phase[];
}

export interface ActivityOption {
  id: string;
  letter: string;
  word: string;
  icon: string;
  colorClass: string;
  isCorrect: boolean;
}

export interface ActivityQuestion {
  id: string;
  phaseId: string;
  targetLetter: string;
  targetWord: string;
  phonemeSound: string;
  spokenPrompt: string;
  hintText: string;
  options: ActivityOption[];
}

export interface Medal {
  id: string;
  title: string;
  description: string;
  icon: string;
  category: 'alfabeto' | 'conquista' | 'dedicacao' | 'aventura' | 'leitura';
  unlocked: boolean;
  unlockedDate?: string;
  color: string;
}

export interface BnccSkill {
  code: string;
  title: string;
  description: string;
  progress: number; // 0 to 100
}

export interface ParentTip {
  title: string;
  activity: string;
  targetSkill: string;
}

export interface StoryPage {
  pageNumber: number;
  text: string;
  illustrationDescription: string;
  sceneEmoji: string;
  highlightWord: string;
  highlightLetter: string;
  accentBg: string;
}

export interface Storybook {
  id: string;
  title: string;
  theme: string;
  summary: string;
  moral: string;
  coverEmoji: string;
  coverAccent: string;
  isGenerated?: boolean;
  pages: StoryPage[];
}

export interface TeacherChatMessage {
  id: string;
  profileId: string;
  role: 'child' | 'teacher';
  text: string;
  timestamp: string;
}

export type ScreenState =
  | 'auth'
  | 'map'
  | 'activity'
  | 'feedback'
  | 'cycle_unlock'
  | 'progress'
  | 'dashboard'
  | 'library';

