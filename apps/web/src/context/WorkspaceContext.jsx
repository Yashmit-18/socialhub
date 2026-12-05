import { memberCan, needsApproval } from '@socialhub/shared';
import { createContext, useContext, useMemo } from 'react';

const WorkspaceContext = createContext(null);

export function WorkspaceProvider({ workspace, children }) {
  const value = useMemo(
    () => ({
      workspace,
      membership: workspace.membership,
      role: workspace.membership.role,
      /**
       * UI gating only — the API enforces every permission independently. Follows the
       * workspace's rules: with approval required, editors cannot publish.
       */
      can: (permission) => memberCan(workspace.membership.role, permission, workspace),
      /** Their posts go to an owner or admin for review instead of being published. */
      needsApproval: needsApproval(workspace.membership.role, workspace),
    }),
    [workspace],
  );
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside a workspace route');
  return ctx;
}

export function useOptionalWorkspace() {
  return useContext(WorkspaceContext);
}
