import { Button, OGDialog, OGDialogTemplate, Spinner } from '@librechat/client';
import { useLocalize } from '~/hooks';

/** Asks before a voice, its cloud copy and its stored files are removed. */
export default function DeleteDialog({
  label,
  open,
  busy,
  onClose,
  onConfirm,
  cloud = true,
}: {
  label: string;
  /** Whether the voice may have a cloud copy (route A is offered) */
  cloud?: boolean;
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const localize = useLocalize();
  return (
    <OGDialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <OGDialogTemplate
        title={localize('com_admin_voices_delete_title', { 0: label })}
        description={localize(
          cloud ? 'com_admin_voices_delete_warning' : 'com_admin_voices_delete_warning_single',
        )}
        className="w-11/12 md:max-w-lg"
        showCloseButton={false}
        main={null}
        buttons={
          <Button variant="destructive" onClick={onConfirm} disabled={busy} aria-busy={busy}>
            {busy ? <Spinner className="size-4" /> : localize('com_admin_voices_delete_confirm')}
          </Button>
        }
      />
    </OGDialog>
  );
}
