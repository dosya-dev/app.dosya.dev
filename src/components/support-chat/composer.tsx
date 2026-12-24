import { useEffect, useRef } from 'react';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { addImages } from '@/components/support/accept-images';
import { AttachImages } from '@/components/support/attach-images';
import { useSupportChat } from '@/stores/support-chat';
import type { SendFailure } from '@/lib/support-chat/draft';
import type { MessageKey } from '@/i18n/keys';
import { useT } from '@/lib/i18n';
import { toast } from '@/lib/toast';

const MAX_IMAGES = 10;
const TYPING_IDLE_MS = 3000;

/** What the person reads when a message comes back: a title and, where we know more, the reason. */
const FAILURE_TEXT: Record<SendFailure, [MessageKey, MessageKey?]> = {
  too_large: ['common.error.imageTooLarge', 'common.error.eachImageMustBeUnder5Mb'],
  not_image: ['common.error.notAnImage', 'common.error.onlyPngJpegWebpAndGifAreAllowed'],
  offline: ['sharing.error.couldNotSend', 'common.error.canTReachTheServerCheckYourConnectionAnd'],
  other: ['sharing.error.couldNotSend'],
};

/** Textarea + Screenshot + Send; replaced by a plain line for free plans. What is in it lives in the store: this comes and goes. */
export function Composer() {
  const t = useT();
  const conn = useSupportChat((s) => s.conn);
  const notAvailable = useSupportChat((s) => s.notAvailable);
  const { body: text, files } = useSupportChat((s) => s.box);
  const lastFailedDraft = useSupportChat((s) => s.lastFailedDraft);
  const send = useSupportChat((s) => s.send);
  const setBox = useSupportChat((s) => s.setBox);
  const setTyping = useSupportChat((s) => s.setTyping);
  const takeFailedDraft = useSupportChat((s) => s.takeFailedDraft);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A message that failed to send comes back with its images, in front of what was typed since.
  useEffect(() => {
    if (lastFailedDraft == null) return;
    // Taken, not read: a second run of this effect must not put the same message in twice.
    const failed = takeFailedDraft();
    if (failed?.why) {
      const [title, reason] = FAILURE_TEXT[failed.why];
      toast.error(t(title), reason && t(reason));
    }
  }, [lastFailedDraft, takeFailedDraft, t]);

  useEffect(() => () => { if (typingTimer.current) clearTimeout(typingTimer.current); }, []);

  if (notAvailable) {
    return (
      <p className="border-t p-3 text-sm text-muted-foreground">
        {t('support-chat.description.liveChatIsAvailableOnPaidPlans')}
      </p>
    );
  }

  const disabled = conn === 'closed';
  const stopTyping = () => {
    if (typingTimer.current) { clearTimeout(typingTimer.current); typingTimer.current = null; setTyping(false); }
  };
  const onChange = (v: string) => {
    setBox({ body: v });
    if (!typingTimer.current) setTyping(true);
    else clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
  };
  const submit = () => {
    const body = text.trim();
    if (disabled || (!body && files.length === 0)) return;
    stopTyping();
    // Images that came back stand next to the ones added since. What one message cannot take stays for the next.
    void send(body, files.slice(0, MAX_IMAGES));
    setBox({ body: '', files: files.slice(MAX_IMAGES) });
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
    if (images.length === 0) return;
    e.preventDefault();
    setBox({ files: addImages(files, images, MAX_IMAGES) });
  };

  return (
    <div className="border-t p-2.5 flex flex-col gap-2">
      <Textarea
        value={text}
        disabled={disabled}
        rows={2}
        placeholder={t('support-chat.placeholder.writeAMessage')}
        aria-label={t('support-chat.placeholder.writeAMessage')}
        className="min-h-12 max-h-32 resize-none"
        onChange={(e) => onChange(e.target.value)}
        onPaste={onPaste}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex items-center justify-between gap-2">
        <AttachImages files={files} onChange={(next) => setBox({ files: next })} disabled={disabled} max={MAX_IMAGES} label={t('support-chat.action.screenshot')} />
        <Button type="button" size="sm" disabled={disabled || (!text.trim() && files.length === 0)} onClick={submit}>
          <Send className="size-3.5 me-1.5 rtl:-scale-x-100" /> {t('support-chat.action.send')}
        </Button>
      </div>
    </div>
  );
}
