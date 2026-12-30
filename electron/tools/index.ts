// The list of all tools together. "..." pours the content of each small list into one big one.
//
// Every catalog tool maps to exactly one implementation. test/tools.test.ts checks that none is missing.
import type { ToolName } from '../policy';
import { devTools } from './dev';
import { codeTools } from './code';
import { deviceTools } from './devices';
import { folderTools } from './folders';
import { fileTools } from './files';
import { gotoTools } from './goto';
import { handsTools } from './hands';
import { localTools } from './local';
import { mailTools } from './mail';
import { mediaTools } from './media';
import { scheduleTools } from './schedule';
import { screenTools } from './screen';
import type { Tool } from './rt';
import { sortTools } from './sort';
import { shellTools } from './shell';
import { uiTools } from './ui';
import { webTools } from './web';

export const tools = { ...fileTools, ...webTools, ...mediaTools, ...localTools, ...gotoTools, ...scheduleTools, ...deviceTools, ...screenTools, ...uiTools, ...devTools, ...handsTools, ...codeTools, ...folderTools, ...sortTools, ...mailTools, ...shellTools } as Record<ToolName, Tool<any>>;
