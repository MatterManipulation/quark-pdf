import { defineUi } from "@matter/sdk/window";
import { Controller } from "./Controller.js";
import { DocumentGluon } from "./DocumentGluon.js";
import { DocumentPlace } from "./DocumentView.js";
import { LibraryPlace } from "./LibraryView.js";
import { views } from "./views.js";
// Its styles by surface, in this order: each may build on the ones before it.
import "./styles/base.css";
import "./styles/document.css";
import "./styles/held.css";
import "./styles/marks.css";
import "./styles/writing.css";
import "./styles/sidebar.css";
import "./styles/library.css";
import "./styles/touch.css";

export default defineUi({
  views,
  components: { library: LibraryPlace, review: DocumentPlace, document: DocumentGluon },
  Controller,
});
