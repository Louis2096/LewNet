import './math';
import './logical';
import './text';
import './date';
import './lookup';
import './finance';

import type { FunctionDef } from '../types';
import { registry } from './helpers';
import { germanFunctionName } from '../functionNames';

export { registry };

export function getFunction(name: string): FunctionDef | undefined {
  return registry.get(name);
}

export interface FunctionInfo {
  name: string;
  germanName?: string;
  category: FunctionDef['category'];
  description: string;
  args: string;
}

/** Function catalog for autocomplete and help in the UI. */
export function listFunctions(): FunctionInfo[] {
  return [...registry.values()]
    .map((d) => ({
      name: d.name,
      germanName: germanFunctionName(d.name),
      category: d.category,
      description: d.description,
      args: d.args,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
