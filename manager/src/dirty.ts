import { useLayoutEffect } from "react";
import { useBlocker } from "react-router-dom";
const changes = new Set<symbol>();
export function useDirty(dirty: boolean) {
  useLayoutEffect(() => {
    if (!dirty) return;
    const key = Symbol();
    changes.add(key);
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      changes.delete(key);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);
}
export function discard(dirty = changes.size > 0) {
  return (
    !dirty || window.confirm("저장하지 않은 변경 사항이 사라져요. 계속할까요?")
  );
}
export function useLeaveGuard() {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && changes.size > 0,
  );
  useLayoutEffect(() => {
    if (blocker.state === "blocked") {
      if (discard()) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker]);
}
