import { create } from 'zustand';

export interface Note {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
}

interface NoteState {
  notes: Note[];
  push: (text: string, kind?: Note['kind']) => void;
  dismiss: (id: number) => void;
}

let seq = 0;

export const useNotes = create<NoteState>((set, get) => ({
  notes: [],
  push: (text, kind = 'info') => {
    const id = ++seq;
    set({ notes: [...get().notes.slice(-2), { id, text, kind }] });
    setTimeout(() => get().dismiss(id), kind === 'error' ? 7000 : 3800);
  },
  dismiss: (id) => set({ notes: get().notes.filter((n) => n.id !== id) }),
}));

export const notify = (text: string, kind?: Note['kind']) => useNotes.getState().push(text, kind);
