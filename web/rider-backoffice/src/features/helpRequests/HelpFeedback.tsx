// 공통 명령 결과 표시 + 이 메뉴에서만 나오는 거절 code(HELP_REQUEST_CLOSED·HELP_REQUEST_HAS_CASE) 문구를 덧붙인다.
// 공통 문구(src/shared/messages.ts)는 고치지 않는다 — 이 메뉴 문구에만 둔다.
import type { ReactNode } from 'react';

import { CommandFeedback, failureCode, type Command } from '@pmart/web-ui';
import { helpMessages } from './messages';

export function HelpFeedback<V, T>({ command, children }: { readonly command: Command<V, T>; readonly children?: (result: T) => ReactNode }) {
  const code = command.phase.kind === 'rejected' ? failureCode(command.phase.failure) : undefined;
  const hint = code ? helpMessages.problem[code] : undefined;
  return (
    <>
      <CommandFeedback command={command} {...(children ? { children } : {})} />
      {hint && (
        <p className="text-sm text-error" data-testid="help-problem-hint">
          {hint}
        </p>
      )}
    </>
  );
}
