import { create } from 'zustand';

// One dialog, opened from the account menu (and later from anywhere else), so
// the state is a store rather than a prop. Same shape as stores/report-problem.

interface FeedbackState {
  open: boolean;
  openFeedback: () => void;
  closeFeedback: () => void;
}

export const useFeedback = create<FeedbackState>((set) => ({
  open: false,
  openFeedback: () => set({ open: true }),
  closeFeedback: () => set({ open: false }),
}));

export function openFeedback(): void {
  useFeedback.getState().openFeedback();
}
