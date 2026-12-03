import { appendTool } from './append.js';
import { createPageTool } from './create_page.js';
import { fetchPageTool } from './fetch_page.js';
import type { ToolDef } from './gate.js';
import { queryDataSourceTool } from './query_data_source.js';
import { searchTool } from './search.js';
import { trashPageTool } from './trash_page.js';
import { updatePageTool } from './update_page.js';
import { whoamiTool } from './whoami.js';

export const TOOLS = [
  whoamiTool,
  searchTool,
  fetchPageTool,
  queryDataSourceTool,
  createPageTool,
  appendTool,
  updatePageTool,
  trashPageTool,
] as unknown as ToolDef[];
