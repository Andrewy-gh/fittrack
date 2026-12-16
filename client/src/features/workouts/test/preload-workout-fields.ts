// These tests measure editor behavior, not cold Vite transforms. Load the real
// lazy fields before the first timed UI assertion, especially on Windows.
import "@/components/form/date-picker";
import "@/components/form/notes-textarea";
import "../components/form/workout-focus-combobox";
