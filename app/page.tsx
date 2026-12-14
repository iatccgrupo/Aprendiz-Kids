'use client';

import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Navbar } from '@/components/Navbar';
import { AuthScreen } from '@/components/AuthScreen';
import { TrailMapScreen } from '@/components/TrailMapScreen';
import { ActivityScreen } from '@/components/ActivityScreen';
import { FeedbackScreen } from '@/components/FeedbackScreen';
import { ProgressScreen } from '@/components/ProgressScreen';
import { ParentDashboard, ParentalGateModal } from '@/components/ParentDashboard';
import { StorybookScreen } from '@/components/StorybookScreen';
import { LiveVoiceAssistant } from '@/components/LiveVoiceAssistant';
import { CycleCelebrationScreen } from '@/components/CycleCelebrationScreen';
import {
  ScreenState,
  ChildProfile,
  LevelInfo,
  Phase,
  ActivityOption,
  Medal,
  Storybook,
  TeacherChatMessage,
} from '@/lib/types';
import {
  INITIAL_LEVELS,
  INITIAL_MEDALS,
  applyCycleUnlockToLevels,
  createBlankMedals,
  createInitialLevelsForCycle,
  getEducacaoInfantilProgressStats,
  getQuestionByPhaseId,
  isEducacaoInfantilCompleted,
  isPrimeiroAnoAccessible,
  isPrimeiroAnoAgeGroup,
  reconcileLevelsWithCanonical,
} from '@/lib/game-data';
import {
  DEFAULT_GEMINI_TTS_VOICE,
  buildPrimeiroAnoUnlockSpeech,
  playPopSound,
  playSuccessSound,
  prefetchSpeechInPortuguese,
  stopSpeaking,
} from '@/lib/sound';
import {
  savePhaseProgressToSupabase,
  saveMedalToSupabase,
  logActivityToSupabase,
  signOutWithSupabase,
  saveInitialProgressForChildToSupabase,
  unlockPrimeiroAnoInSupabase,
  saveLocalAccountWorkspace,
  loadAllLocalTeacherChatHistory,
  loadLocalTeacherChatHistory,
  mergeTeacherChatMessages,
  saveLocalTeacherChatHistory,
  saveTeacherChatMessageToSupabase,
  syncTeacherChatHistoryWithSupabase,
  isUuid,
  RestoredWorkspace,
} from '@/lib/supabase/service';
import { isPhonemeAnswerCorrect } from '@/lib/utils';

const emptySubscribe = () => () => {};

function useHasMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export default function HomePage() {
  const hasMounted = useHasMounted();
  // Child Profile State with lazy initialization
  const [childProfile, setChildProfile] = useState<ChildProfile | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const saved = localStorage.getItem('aventura_child_profile');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  // Navigation Screen State: The first screen is ALWAYS the Cadastro de Login e Senha ('auth')
  const [currentScreen, setCurrentScreen] = useState<ScreenState>('auth');
  const [authInitialStep, setAuthInitialStep] = useState<'auth' | 'child_profile'>('auth');

  const [isParentGateOpen, setIsParentGateOpen] = useState(false);

  // Game Levels & Phases (always reconciled with canonical Fase 1-15 order & cycle unlock state)
  const [levels, setLevels] = useState<LevelInfo[]>(() => {
    if (typeof window === 'undefined') return INITIAL_LEVELS;
    try {
      const saved = localStorage.getItem('aventura_levels');
      const savedProfileRaw = localStorage.getItem('aventura_child_profile');
      const savedProfile = savedProfileRaw
        ? (JSON.parse(savedProfileRaw) as ChildProfile)
        : null;
      const startedDirectlyInPrimeiroAno =
        savedProfile?.cycleOrigin === 'primeiro_ano' ||
        (isPrimeiroAnoAgeGroup(savedProfile?.ageGroup) &&
          !(saved && isEducacaoInfantilCompleted(JSON.parse(saved) as LevelInfo[])));
      return saved
        ? reconcileLevelsWithCanonical(
            JSON.parse(saved) as LevelInfo[],
            Boolean(savedProfile?.primeiroAnoUnlocked),
            Boolean(startedDirectlyInPrimeiroAno)
          )
        : INITIAL_LEVELS;
    } catch {
      return INITIAL_LEVELS;
    }
  });

  const [currentPhase, setCurrentPhase] = useState<Phase>(() => {
    if (typeof window === 'undefined') return INITIAL_LEVELS[0].phases[2];
    try {
      const saved = localStorage.getItem('aventura_levels');
      if (saved) {
        const parsed = JSON.parse(saved) as LevelInfo[];
        const active = parsed.flatMap((l) => l.phases).find((p) => p.status === 'current');
        if (active) return active;
      }
    } catch {}
    return INITIAL_LEVELS[0].phases[2];
  });
  const [justUnlockedPrimeiroAno, setJustUnlockedPrimeiroAno] = useState(false);

  // Activity & Feedback State (question sempre derivada de currentPhase.id)
  const [lastSelectedOption, setLastSelectedOption] = useState<ActivityOption | null>(null);
  const [isAnswerCorrect, setIsAnswerCorrect] = useState(false);

  // Medals & Gamification (merge any newly added medals with saved local state)
  const [medals, setMedals] = useState<Medal[]>(() => {
    if (typeof window === 'undefined') return INITIAL_MEDALS;
    try {
      const saved = localStorage.getItem('aventura_medals');
      if (!saved) return INITIAL_MEDALS;
      const parsed = JSON.parse(saved) as Medal[];
      const savedMap = new Map(parsed.map((m) => [m.id, m]));
      return INITIAL_MEDALS.map((base) => savedMap.get(base.id) || base);
    } catch {
      return INITIAL_MEDALS;
    }
  });

  // Storybook Library state (hydration-safe via hasMounted)
  const [completedBookIds, setCompletedBookIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem('aventura_completed_books');
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [customBooks, setCustomBooks] = useState<Storybook[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem('aventura_custom_books');
      return saved ? (JSON.parse(saved) as Storybook[]) : [];
    } catch {
      return [];
    }
  });

  // Sound Control & Live Voice Conversation Modal
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isLiveVoiceOpen, setIsLiveVoiceOpen] = useState(false);

  // Per-profile teacher chat history state (persisted in localStorage + Supabase)
  const [chatHistoryByProfile, setChatHistoryByProfile] = useState<
    Record<string, TeacherChatMessage[]>
  >(() => {
    if (typeof window === 'undefined') return {};
    return loadAllLocalTeacherChatHistory();
  });

  const activeChildProfile = hasMounted ? childProfile : null;
  const activeLevels = hasMounted ? levels : INITIAL_LEVELS;
  const activeMedals = hasMounted ? medals : INITIAL_MEDALS;
  const activeCompletedBookIds = hasMounted ? completedBookIds : [];
  const activeCustomBooks = hasMounted ? customBooks : [];
  const activeChildProfileId = activeChildProfile?.id || '';
  const activeTeacherChatHistory =
    hasMounted && activeChildProfileId
      ? chatHistoryByProfile[activeChildProfileId] || []
      : [];
  const isAuthenticatedForLiveVoice =
    Boolean(activeChildProfile) && currentScreen !== 'auth';

  // Sincroniza histórico do chat da Professora com o localStorage e Supabase ao montar ou trocar de perfil
  useEffect(() => {
    if (!activeChildProfileId) return;
    let cancelled = false;
    const localSnapshot = loadLocalTeacherChatHistory(activeChildProfileId);

    void syncTeacherChatHistoryWithSupabase(activeChildProfileId, localSnapshot).then(
      (synced) => {
        if (cancelled || synced.length === 0) return;
        setChatHistoryByProfile((prev) => ({
          ...prev,
          [activeChildProfileId]: mergeTeacherChatMessages(
            activeChildProfileId,
            prev[activeChildProfileId],
            synced
          ),
        }));
      }
    );

    return () => {
      cancelled = true;
    };
  }, [activeChildProfileId]);

  const handleAppendChatMessage = useCallback((message: TeacherChatMessage) => {
    if (!message.profileId || !message.text.trim()) return;

    setChatHistoryByProfile((prev) => {
      const merged = mergeTeacherChatMessages(
        message.profileId,
        prev[message.profileId],
        [message]
      );
      saveLocalTeacherChatHistory(message.profileId, merged);

      try {
        const rawAcc = localStorage.getItem('aventura_parent_account');
        if (rawAcc) {
          const acc = JSON.parse(rawAcc) as { email?: string; name?: string; userId?: string };
          if (acc.email) {
            const rawChild = localStorage.getItem('aventura_child_profile');
            const parsedChild = rawChild ? (JSON.parse(rawChild) as ChildProfile) : null;
            const rawLevels = localStorage.getItem('aventura_levels');
            const parsedLevels = rawLevels ? (JSON.parse(rawLevels) as LevelInfo[]) : INITIAL_LEVELS;
            const rawMedals = localStorage.getItem('aventura_medals');
            const parsedMedals = rawMedals ? (JSON.parse(rawMedals) as Medal[]) : INITIAL_MEDALS;
            const rawBooks = localStorage.getItem('aventura_completed_books');
            const parsedBooks = rawBooks ? (JSON.parse(rawBooks) as string[]) : [];
            if (parsedChild && parsedChild.id === message.profileId) {
              saveLocalAccountWorkspace(acc.email, {
                parentName: acc.name,
                parentId: acc.userId,
                child: parsedChild,
                levels: parsedLevels,
                medals: parsedMedals,
                completedBookIds: parsedBooks,
                teacherChatHistory: merged,
              });
            }
          }
        }
      } catch {}

      return {
        ...prev,
        [message.profileId]: merged,
      };
    });

    if (isUuid(message.profileId)) {
      void saveTeacherChatMessageToSupabase(message);
    }
  }, []);

  // Calculate total stars (trail phases + completed storybooks)
  const phaseStars = activeLevels.reduce((acc, lvl) => {
    return acc + lvl.phases.reduce((pAcc, p) => pAcc + p.starsEarned, 0);
  }, 0);
  const totalStars = phaseStars + activeCompletedBookIds.length * 3;

  // Calculate completed phases
  const completedPhasesCount = activeLevels.reduce((acc, lvl) => {
    return acc + lvl.phases.filter((p) => p.status === 'completed').length;
  }, 0);

  const totalPhasesCount = activeLevels.reduce((acc, lvl) => acc + lvl.phases.length, 0);
  const primeiroAnoUnlocked = isPrimeiroAnoAccessible(activeLevels, activeChildProfile);
  const edInfantilStats = getEducacaoInfantilProgressStats(activeLevels);

  // Helper to mirror active child + completed stages into per-email local backup
  const persistAccountBackup = (
    profile: ChildProfile | null,
    nextLevels: LevelInfo[],
    nextMedals: Medal[],
    nextCompletedBooks: string[],
    nextChatHistory?: TeacherChatMessage[]
  ) => {
    if (!profile) return;
    try {
      const rawAcc = localStorage.getItem('aventura_parent_account');
      if (!rawAcc) return;
      const acc = JSON.parse(rawAcc) as {
        email?: string;
        name?: string;
        userId?: string;
      };
      if (!acc.email) return;
      const resolvedChat =
        nextChatHistory ||
        chatHistoryByProfile[profile.id] ||
        loadLocalTeacherChatHistory(profile.id);
      saveLocalAccountWorkspace(acc.email, {
        parentName: acc.name,
        parentId: acc.userId,
        child: profile,
        levels: nextLevels,
        medals: nextMedals,
        completedBookIds: nextCompletedBooks,
        teacherChatHistory: resolvedChat,
      });
    } catch {}
  };

  // Complete child profile from AuthScreen (restoring saved stages/medals/books if returned)
  const handleCompleteProfile = (
    profile: ChildProfile,
    restoredWorkspace?: Partial<RestoredWorkspace>
  ) => {
    let nextLevels = levels;
    if (restoredWorkspace?.levels) {
      const cleanInfantilBase =
        (profile.cycleOrigin === 'primeiro_ano' ||
          isPrimeiroAnoAgeGroup(profile.ageGroup)) &&
        !isEducacaoInfantilCompleted(restoredWorkspace.levels);
      nextLevels = reconcileLevelsWithCanonical(
        restoredWorkspace.levels,
        Boolean(profile.primeiroAnoUnlocked),
        cleanInfantilBase
      );
      setLevels(nextLevels);
      try {
        localStorage.setItem('aventura_levels', JSON.stringify(nextLevels));
      } catch {}
    }

    const activePhase =
      nextLevels.flatMap((l) => l.phases).find((p) => p.status === 'current') ||
      nextLevels[0].phases[0];
    setCurrentPhase(activePhase);

    const edInfantilDone = isEducacaoInfantilCompleted(nextLevels);
    const isUnlocked = isPrimeiroAnoAccessible(nextLevels, profile);
    const resolvedOrigin =
      profile.cycleOrigin ||
      (isUnlocked && !edInfantilDone ? 'primeiro_ano' : 'educacao_infantil');

    const syncedProfile: ChildProfile = {
      ...profile,
      cycleOrigin: resolvedOrigin,
      primeiroAnoUnlocked: isUnlocked,
      cycleStage: isUnlocked ? 'primeiro_ano' : 'educacao_infantil',
      ageGroup: isUnlocked ? '1º Ano Fundamental (6 a 7 anos)' : profile.ageGroup,
    };

    setChildProfile(syncedProfile);
    try {
      localStorage.setItem('aventura_child_profile', JSON.stringify(syncedProfile));
    } catch {}

    let nextMedals = medals;
    if (restoredWorkspace?.medals) {
      const savedMap = new Map(restoredWorkspace.medals.map((m) => [m.id, m]));
      const medalBase =
        resolvedOrigin === 'primeiro_ano' ? createBlankMedals() : INITIAL_MEDALS;
      nextMedals = medalBase.map((base) => savedMap.get(base.id) || base);
      setMedals(nextMedals);
      try {
        localStorage.setItem('aventura_medals', JSON.stringify(nextMedals));
      } catch {}
    }

    let nextBooks = completedBookIds;
    if (restoredWorkspace?.completedBookIds) {
      nextBooks = restoredWorkspace.completedBookIds;
      setCompletedBookIds(nextBooks);
      try {
        localStorage.setItem(
          'aventura_completed_books',
          JSON.stringify(nextBooks)
        );
      } catch {}
    }

    const restoredChat = mergeTeacherChatMessages(
      syncedProfile.id,
      loadLocalTeacherChatHistory(syncedProfile.id),
      chatHistoryByProfile[syncedProfile.id],
      restoredWorkspace?.teacherChatHistory
    );
    saveLocalTeacherChatHistory(syncedProfile.id, restoredChat);
    setChatHistoryByProfile((prev) => ({
      ...prev,
      [syncedProfile.id]: restoredChat,
    }));

    persistAccountBackup(syncedProfile, nextLevels, nextMedals, nextBooks, restoredChat);

    if (isUuid(syncedProfile.id)) {
      void saveInitialProgressForChildToSupabase(
        syncedProfile.id,
        nextLevels,
        nextMedals,
        nextBooks,
        syncedProfile
      );
      void syncTeacherChatHistoryWithSupabase(syncedProfile.id, restoredChat).then(
        (syncedChat) => {
          setChatHistoryByProfile((prev) => ({
            ...prev,
            [syncedProfile.id]: mergeTeacherChatMessages(
              syncedProfile.id,
              prev[syncedProfile.id],
              syncedChat
            ),
          }));
        }
      );
    }

    setJustUnlockedPrimeiroAno(false);
    setAuthInitialStep('auth');
    setCurrentScreen('map');
  };

  // Start a specific phase (question derivada diretamente de phase.id)
  const handleSelectPhase = (phase: Phase) => {
    setCurrentPhase(phase);
    setCurrentScreen('activity');
  };

  // Handle Answer Selection in Activity Screen
  const handleAnswerSelected = (option: ActivityOption) => {
    const isCorrect =
      isPhonemeAnswerCorrect(option.letter, currentQuestion.targetLetter) || option.isCorrect;

    setLastSelectedOption({ ...option, isCorrect });
    setIsAnswerCorrect(isCorrect);

    // Sincronizar log de atividade com Supabase
    if (childProfile) {
      logActivityToSupabase({
        childId: childProfile.id,
        phaseId: currentPhase.id,
        questionId: currentQuestion.id,
        targetLetter: currentQuestion.targetLetter,
        targetWord: currentQuestion.targetWord,
        chosenOptionLetter: option.letter,
        isCorrect,
      });
    }

    if (isCorrect) {
      const wasPrimeiroAnoUnlocked = isPrimeiroAnoAccessible(levels, childProfile);

      // Sincronizar fase concluída no Supabase
      if (childProfile) {
        savePhaseProgressToSupabase(
          childProfile.id,
          currentPhase.id,
          currentPhase.levelId,
          3,
          'completed'
        );
      }

      // Mark current phase as completed with 3 stars!
      const completedLevels = levels.map((lvl) => ({
        ...lvl,
        phases: lvl.phases.map((p) => {
          if (p.id === currentPhase.id) {
            return { ...p, status: 'completed' as const, starsEarned: 3 };
          }
          return p;
        }),
      }));

      // Unlock next phase if available within eligible cycle
      const allPhases = completedLevels.flatMap((lvl) => lvl.phases);
      const currentIndex = allPhases.findIndex((p) => p.id === currentPhase.id);

      if (currentIndex >= 0 && currentIndex + 1 < allPhases.length) {
        const nextPhaseId = allPhases[currentIndex + 1].id;
        completedLevels.forEach((lvl) => {
          lvl.phases.forEach((p) => {
            if (p.id === nextPhaseId && p.status === 'locked') {
              p.status = 'current';
            }
          });
        });
      }

      // Enforce 100% Educação Infantil completion rule & auto-unlock 1º Ano
      const edInfantilCompletedNow = isEducacaoInfantilCompleted(completedLevels);
      const updatedLevels = applyCycleUnlockToLevels(
        completedLevels,
        wasPrimeiroAnoUnlocked || edInfantilCompletedNow
      );
      const unlockedCycleNow = edInfantilCompletedNow && !wasPrimeiroAnoUnlocked;

      const level1Completed = updatedLevels[0].phases.every((p) => p.status === 'completed');
      const level3Completed = updatedLevels[2]?.phases.every((p) => p.status === 'completed');

      setLevels(updatedLevels);
      try {
        localStorage.setItem('aventura_levels', JSON.stringify(updatedLevels));
      } catch {}

      let nextChildProfile = childProfile;
      if (edInfantilCompletedNow && childProfile) {
        const unlockedDateStr =
          childProfile.primeiroAnoUnlockedAt || new Date().toLocaleDateString('pt-BR');
        nextChildProfile = {
          ...childProfile,
          cycleStage: 'primeiro_ano',
          ageGroup: '1º Ano Fundamental (6 a 7 anos)',
          primeiroAnoUnlocked: true,
          primeiroAnoUnlockedAt: unlockedDateStr,
        };
        setChildProfile(nextChildProfile);
        try {
          localStorage.setItem('aventura_child_profile', JSON.stringify(nextChildProfile));
        } catch {}
      }

      // Sincronizar medalhas e desbloqueio de ciclo no Supabase
      if (nextChildProfile) {
        saveMedalToSupabase(nextChildProfile.id, 'm4');
        if (level1Completed) {
          saveMedalToSupabase(nextChildProfile.id, 'm5');
        }
        if (level3Completed) {
          saveMedalToSupabase(nextChildProfile.id, 'm8');
        }
        if (totalStars + 3 >= 15) {
          saveMedalToSupabase(nextChildProfile.id, 'm6');
        }
        if (edInfantilCompletedNow) {
          void unlockPrimeiroAnoInSupabase(nextChildProfile.id);
        }
      }

      // Unlock medals if criteria met
      setMedals((prevMedals) => {
        const updatedMedals = prevMedals.map((m) => {
          if (m.id === 'm4' && !m.unlocked) {
            return { ...m, unlocked: true, unlockedDate: 'Hoje' };
          }
          if (m.id === 'm5' && level1Completed && !m.unlocked) {
            return { ...m, unlocked: true, unlockedDate: 'Hoje' };
          }
          if (m.id === 'm8' && level3Completed && !m.unlocked) {
            return { ...m, unlocked: true, unlockedDate: 'Hoje' };
          }
          if (m.id === 'm6' && totalStars + 3 >= 15 && !m.unlocked) {
            return { ...m, unlocked: true, unlockedDate: 'Hoje' };
          }
          if (m.id === 'm11' && edInfantilCompletedNow && !m.unlocked) {
            return { ...m, unlocked: true, unlockedDate: 'Hoje' };
          }
          return m;
        });
        try {
          localStorage.setItem('aventura_medals', JSON.stringify(updatedMedals));
        } catch {}
        persistAccountBackup(
          nextChildProfile,
          updatedLevels,
          updatedMedals,
          completedBookIds
        );
        return updatedMedals;
      });

      if (unlockedCycleNow) {
        setJustUnlockedPrimeiroAno(true);
        if (soundEnabled) {
          prefetchSpeechInPortuguese(
            buildPrimeiroAnoUnlockSpeech(nextChildProfile?.name),
            false,
            DEFAULT_GEMINI_TTS_VOICE
          );
        }
        setCurrentScreen('cycle_unlock');
        return;
      }
    }

    setCurrentScreen('feedback');
  };

  // Progress to next unlocked phase in canonical order
  const handleNextQuestion = () => {
    const allPhases = activeLevels.flatMap((lvl) => lvl.phases);
    const currentIdx = allPhases.findIndex((p) => p.id === currentPhase.id);
    const unlockedPhases = allPhases.filter((p) => p.status !== 'locked');

    let nextPhase: Phase | undefined;
    if (currentIdx >= 0) {
      nextPhase = allPhases
        .slice(currentIdx + 1)
        .find((p) => p.status !== 'locked');
    }
    if (!nextPhase) {
      nextPhase = unlockedPhases[0] || allPhases[0];
    }

    if (nextPhase) {
      setCurrentPhase(nextPhase);
    }

    setCurrentScreen('activity');
  };

  // Retry the same question
  const handleRetryQuestion = () => {
    setCurrentScreen('activity');
  };

  // Add AI-generated storybook
  const handleAddCustomBook = (book: Storybook) => {
    setCustomBooks((prev) => {
      const updated = [book, ...prev];
      try {
        localStorage.setItem('aventura_custom_books', JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  // Complete reading a storybook: reward stars, unlock reading medals, and sync with Supabase
  const handleCompleteBook = (book: Storybook) => {
    const isNewCompletion = !completedBookIds.includes(book.id);
    const updatedCompletedBooks = isNewCompletion
      ? [...completedBookIds, book.id]
      : completedBookIds;

    if (isNewCompletion) {
      setCompletedBookIds(updatedCompletedBooks);
      try {
        localStorage.setItem(
          'aventura_completed_books',
          JSON.stringify(updatedCompletedBooks)
        );
      } catch {}
    }

    const projectedTotalStars =
      levels.reduce(
        (acc, lvl) => acc + lvl.phases.reduce((pAcc, p) => pAcc + p.starsEarned, 0),
        0
      ) +
      updatedCompletedBooks.length * 3;

    const shouldUnlockLiteraryExplorer =
      updatedCompletedBooks.length >= 3 || Boolean(book.isGenerated);

    if (activeChildProfile) {
      void savePhaseProgressToSupabase(
        activeChildProfile.id,
        `book-${book.id}`,
        4,
        3,
        'completed'
      );
      void saveMedalToSupabase(activeChildProfile.id, 'm9');
      if (shouldUnlockLiteraryExplorer) {
        void saveMedalToSupabase(activeChildProfile.id, 'm10');
      }
      if (projectedTotalStars >= 15) {
        void saveMedalToSupabase(activeChildProfile.id, 'm6');
      }
    }

    setMedals((prevMedals) => {
      const updated = prevMedals.map((m) => {
        if (m.id === 'm9' && !m.unlocked) {
          return { ...m, unlocked: true, unlockedDate: 'Hoje' };
        }
        if (m.id === 'm10' && shouldUnlockLiteraryExplorer && !m.unlocked) {
          return { ...m, unlocked: true, unlockedDate: 'Hoje' };
        }
        if (m.id === 'm6' && projectedTotalStars >= 15 && !m.unlocked) {
          return { ...m, unlocked: true, unlockedDate: 'Hoje' };
        }
        return m;
      });

      try {
        localStorage.setItem('aventura_medals', JSON.stringify(updated));
      } catch {}

      persistAccountBackup(
        activeChildProfile,
        levels,
        updated,
        updatedCompletedBooks
      );

      return updated;
    });
  };

  // Reset entire game progress
  const handleResetProgress = () => {
    const startedInPrimeiroAno = activeChildProfile?.cycleOrigin === 'primeiro_ano';
    const nextLevels = startedInPrimeiroAno
      ? createInitialLevelsForCycle('primeiro_ano')
      : INITIAL_LEVELS;
    const nextMedals = startedInPrimeiroAno ? createBlankMedals() : INITIAL_MEDALS;

    setLevels(nextLevels);
    setMedals(nextMedals);
    setCompletedBookIds([]);
    setJustUnlockedPrimeiroAno(false);

    const activeAfterReset =
      nextLevels.flatMap((l) => l.phases).find((p) => p.status === 'current') ||
      nextLevels[0].phases[0];
    setCurrentPhase(activeAfterReset);

    const resetProfile: ChildProfile | null = activeChildProfile
      ? {
          ...activeChildProfile,
          cycleStage: startedInPrimeiroAno ? 'primeiro_ano' : 'educacao_infantil',
          primeiroAnoUnlocked: startedInPrimeiroAno,
          primeiroAnoUnlockedAt: undefined,
        }
      : null;

    if (resetProfile) {
      setChildProfile(resetProfile);
      try {
        localStorage.setItem('aventura_child_profile', JSON.stringify(resetProfile));
      } catch {}
    }

    try {
      localStorage.removeItem('aventura_levels');
      localStorage.removeItem('aventura_medals');
      localStorage.removeItem('aventura_completed_books');
    } catch {}
    persistAccountBackup(resetProfile, nextLevels, nextMedals, []);
    playSuccessSound();
  };

  // Logout / Switch account handler (preserva backup por e-mail e encerra sessão no Supabase)
  const handleLogout = () => {
    persistAccountBackup(
      activeChildProfile,
      activeLevels,
      activeMedals,
      activeCompletedBookIds
    );
    void signOutWithSupabase();
    setChildProfile(null);
    setLevels(INITIAL_LEVELS);
    setMedals(INITIAL_MEDALS);
    setCompletedBookIds([]);
    setJustUnlockedPrimeiroAno(false);
    setAuthInitialStep('auth');
    try {
      localStorage.removeItem('aventura_child_profile');
      localStorage.removeItem('aventura_parent_account');
      localStorage.removeItem('aventura_levels');
      localStorage.removeItem('aventura_medals');
      localStorage.removeItem('aventura_completed_books');
    } catch {}
    setIsLiveVoiceOpen(false);
    stopSpeaking();
    setCurrentScreen('auth');
    playPopSound();
  };

  // Sempre garante sincronia estrita entre a fase ativa e sua questão/opções
  const currentQuestion = getQuestionByPhaseId(currentPhase.id);

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f9ff]">
      {/* Top Navigation Bar */}
      <Navbar
        currentScreen={currentScreen}
        onNavigate={(screen) => {
          playPopSound();
          if (
            !activeChildProfile &&
            (screen === 'map' || screen === 'activity' || screen === 'progress')
          ) {
            setCurrentScreen('auth');
            return;
          }
          if (screen === 'activity') {
            const activeOrFirst =
              activeLevels.flatMap((l) => l.phases).find((p) => p.status === 'current') ||
              activeLevels[0].phases[0];
            setCurrentPhase(activeOrFirst);
          }
          setCurrentScreen(screen);
        }}
        childProfile={activeChildProfile}
        totalStars={totalStars}
        primeiroAnoUnlocked={primeiroAnoUnlocked}
        highlightPrimeiroAno={justUnlockedPrimeiroAno}
        soundEnabled={soundEnabled}
        onToggleSound={() => {
          playPopSound();
          setSoundEnabled(!soundEnabled);
        }}
        onOpenLiveVoice={
          isAuthenticatedForLiveVoice
            ? () => {
                playPopSound();
                setIsLiveVoiceOpen(true);
              }
            : undefined
        }
        onOpenParentGate={() => setIsParentGateOpen(true)}
        onLogout={handleLogout}
      />

      {/* Main Screen Renderer */}
      <main className="flex-1">
        {currentScreen === 'auth' && (
          <AuthScreen
            key={`${authInitialStep}-${activeChildProfile?.id || 'anon'}`}
            existingProfile={activeChildProfile}
            initialStep={authInitialStep}
            currentLevels={activeLevels}
            currentMedals={activeMedals}
            currentCompletedBookIds={activeCompletedBookIds}
            onCompleteProfile={handleCompleteProfile}
            onSkipToPlay={() => {
              if (!activeChildProfile) {
                const defaultProfile: ChildProfile = {
                  id: 'child-default',
                  name: 'Sofia',
                  avatarId: 'fox',
                  ageGroup: '1º Ano (6 anos)',
                  createdAt: new Date().toLocaleDateString('pt-BR'),
                };
                setChildProfile(defaultProfile);
              }
              setCurrentScreen('map');
            }}
          />
        )}

        {currentScreen === 'map' && activeChildProfile && (
          <TrailMapScreen
            levels={activeLevels}
            childProfile={activeChildProfile}
            totalStars={totalStars}
            justUnlockedPrimeiroAno={justUnlockedPrimeiroAno}
            onSelectPhase={handleSelectPhase}
            onNavigateProgress={() => setCurrentScreen('progress')}
          />
        )}

        {currentScreen === 'library' && (
          <StorybookScreen
            childProfile={activeChildProfile}
            soundEnabled={soundEnabled}
            completedBookIds={activeCompletedBookIds}
            customBooks={activeCustomBooks}
            onAddCustomBook={handleAddCustomBook}
            onCompleteBook={handleCompleteBook}
            onNavigateProgress={() =>
              setCurrentScreen(activeChildProfile ? 'progress' : 'auth')
            }
            onNavigateMap={() =>
              setCurrentScreen(activeChildProfile ? 'map' : 'auth')
            }
          />
        )}

        {currentScreen === 'activity' && activeChildProfile && (
          <ActivityScreen
            key={currentQuestion.id}
            question={currentQuestion}
            currentPhase={currentPhase}
            childProfile={activeChildProfile}
            soundEnabled={soundEnabled}
            onAnswerSelected={handleAnswerSelected}
            onBackToMap={() => setCurrentScreen('map')}
          />
        )}

        {currentScreen === 'feedback' && activeChildProfile && lastSelectedOption && (
          <FeedbackScreen
            isCorrect={isAnswerCorrect}
            selectedOption={lastSelectedOption}
            question={currentQuestion}
            childProfile={activeChildProfile}
            soundEnabled={soundEnabled}
            onNextQuestion={handleNextQuestion}
            onRetryQuestion={handleRetryQuestion}
            onBackToMap={() => setCurrentScreen('map')}
          />
        )}

        {currentScreen === 'cycle_unlock' && activeChildProfile && (
          <CycleCelebrationScreen
            childProfile={activeChildProfile}
            soundEnabled={soundEnabled}
            totalStars={totalStars}
            edInfantilTotalPhases={edInfantilStats.totalCount}
            onGoToTrail={() => setCurrentScreen('map')}
            onStartPrimeiroAno={() => {
              const primeiroAnoLevel = activeLevels.find(
                (lvl) => lvl.cycle === 'primeiro_ano' || lvl.id >= 4
              );
              const firstUnlockedPhase =
                primeiroAnoLevel?.phases.find((p) => p.status !== 'locked') ||
                primeiroAnoLevel?.phases[0];
              if (firstUnlockedPhase) {
                setCurrentPhase(firstUnlockedPhase);
              }
              setCurrentScreen('activity');
            }}
          />
        )}

        {currentScreen === 'progress' && activeChildProfile && (
          <ProgressScreen
            childProfile={activeChildProfile}
            totalStars={totalStars}
            medals={activeMedals}
            completedPhasesCount={completedPhasesCount}
            totalPhasesCount={totalPhasesCount}
            currentPhase={currentPhase}
            primeiroAnoUnlocked={primeiroAnoUnlocked}
            onNavigateMap={() => setCurrentScreen('map')}
          />
        )}

        {currentScreen === 'dashboard' && activeChildProfile && (
          <ParentDashboard
            childProfile={activeChildProfile}
            totalStars={totalStars}
            completedPhasesCount={completedPhasesCount}
            totalPhasesCount={totalPhasesCount}
            soundEnabled={soundEnabled}
            onToggleSound={() => setSoundEnabled(!soundEnabled)}
            onResetProgress={handleResetProgress}
            onEditProfile={() => {
              setAuthInitialStep('child_profile');
              setCurrentScreen('auth');
            }}
            onBackToApp={() => setCurrentScreen('map')}
            onLogout={handleLogout}
          />
        )}
      </main>

      {/* Parental Gate Modal for secure area protection */}
      <ParentalGateModal
        isOpen={isParentGateOpen}
        onClose={() => setIsParentGateOpen(false)}
        onSuccess={() => {
          if (!childProfile) {
            const defaultProfile: ChildProfile = {
              id: 'child-default',
              name: 'Sofia',
              avatarId: 'fox',
              ageGroup: '1º Ano Fundamental',
              createdAt: new Date().toLocaleDateString('pt-BR'),
            };
            setChildProfile(defaultProfile);
          }
          setCurrentScreen('dashboard');
        }}
      />

      {/* Conversação por Voz em Tempo Real com a Professora Bia (somente após login) */}
      {isAuthenticatedForLiveVoice && (
        <LiveVoiceAssistant
          key={activeChildProfile?.id || 'guest'}
          isOpen={isLiveVoiceOpen}
          onOpen={() => setIsLiveVoiceOpen(true)}
          onClose={() => setIsLiveVoiceOpen(false)}
          childProfile={activeChildProfile}
          currentScreen={currentScreen}
          currentPhase={currentPhase}
          soundEnabled={soundEnabled}
          chatHistory={activeTeacherChatHistory}
          onAppendChatMessage={handleAppendChatMessage}
        />
      )}

      {/* Playful Child-Safe Footer */}
      <footer className="mt-auto border-t border-blue-100 bg-white/80 py-6 text-center text-xs text-slate-500">
        <div className="mx-auto max-w-5xl px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="font-bold text-slate-600">
            Aventura do Saber · Educação Infantil e Alfabetização Lúdica
          </p>
          <div className="flex items-center gap-4 text-slate-400 font-semibold">
            <span>Alinhado às diretrizes da BNCC</span>
            <span>·</span>
            <span>Ambiente 100% Livre de Anúncios</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
