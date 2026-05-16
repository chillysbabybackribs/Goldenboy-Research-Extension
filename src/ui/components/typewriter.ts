export interface TypewriterController {
  enqueue: (text: string) => void;
  finish: (finalText: string) => Promise<void>;
  stop: () => void;
}

export function createTypewriter(onText: (text: string) => void): TypewriterController {
  let renderedText = "";
  let queuedText = "";
  let timerId: number | undefined;
  let finishResolver: (() => void) | undefined;

  function clearTimer() {
    if (timerId !== undefined) {
      window.clearInterval(timerId);
      timerId = undefined;
    }
  }

  function resolveFinishIfIdle() {
    if (!queuedText && finishResolver) {
      const resolve = finishResolver;
      finishResolver = undefined;
      resolve();
    }
  }

  function writeNextFrame() {
    if (!queuedText) {
      clearTimer();
      resolveFinishIfIdle();
      return;
    }

    const charsPerFrame = queuedText.length > 900 ? 12 : queuedText.length > 300 ? 6 : 2;
    renderedText += queuedText.slice(0, charsPerFrame);
    queuedText = queuedText.slice(charsPerFrame);
    onText(renderedText);

    if (!queuedText) {
      clearTimer();
      resolveFinishIfIdle();
    }
  }

  function startTimer() {
    if (timerId === undefined) {
      timerId = window.setInterval(writeNextFrame, 16);
    }
  }

  return {
    enqueue(text: string) {
      if (!text) {
        return;
      }

      queuedText += text;
      startTimer();
    },
    finish(finalText: string) {
      const pendingText = renderedText + queuedText;
      if (finalText.startsWith(pendingText)) {
        queuedText += finalText.slice(pendingText.length);
      } else if (finalText.startsWith(pendingText.trimEnd())) {
        renderedText = pendingText.trimEnd();
        queuedText = finalText.slice(renderedText.length);
        onText(renderedText);
      } else {
        renderedText = "";
        queuedText = finalText;
      }

      startTimer();

      return new Promise<void>((resolve) => {
        finishResolver = resolve;
        resolveFinishIfIdle();
      });
    },
    stop() {
      clearTimer();
      queuedText = "";
      finishResolver = undefined;
    }
  };
}
