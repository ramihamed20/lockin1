export const variants = {
  A: { title: "Motion 5.2", description: "Current route entrance, timing, drawer gesture and character renderer." },
  B: { title: "Native Fluid", description: "Connected pages, a shared cover and sheets that follow your finger." },
  C: { title: "Expressive Physics", description: "Connected pages and gestures with spring velocity carried through each interruption." }
};

export const pages = {
  dashboard: { title: "Today", tab: "dashboard" },
  materials: { title: "Materials", tab: "materials" },
  subject: { title: "Oral Histology", tab: "materials", parent: "materials" },
  sheet: { title: "Enamel formation", tab: "materials", parent: "subject" },
  plan: { title: "Study Plan", tab: "plan" },
  focus: { title: "Focus Workspace", tab: "materials", parent: "sheet" },
  companions: { title: "Study companions", tab: "companions" }
};

export const lessons = [
  ["Enamel formation", "Ameloblasts · 8 pages · 12 questions"],
  ["Dentin and pulp", "Odontoblasts · 11 pages"],
  ["Cementum", "Attachment and repair · 6 pages"],
  ["Periodontal ligament", "Fibers and support · 9 pages"],
  ["Alveolar bone", "Architecture and remodeling · 12 pages"],
  ["Tooth eruption", "Stages and movement · 7 pages"]
];

export const tasks = [
  ["Review enamel formation", "Read pages 1–8"],
  ["Practice tissue identification", "12 questions"],
  ["Recall the dentin layers", "6 flashcards"]
];

export const walkthrough = [
  [0, "materials"], [850, "subject"], [1850, "sheet"],
  [2850, "options", "sheet"], [3850, "options", ""], [4500, "focus"],
  [5400, "tool", "highlighter"], [6200, "notifications"],
  [7000, "tool", "pen"], [7600, "plan"], [8350, "complete", 0],
  [9550, "companions"], [10450, "react", "boy"], [11000, "react", "girl"]
];
