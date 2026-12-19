import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PairSendPanel } from "@/components/PairSendPanel";

interface PairDialogProps {
  link: string;
  hasPassword?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Device pairing for a link of My Links. Closing the dialog cancels the pairing. */
export function PairDialog({ link, hasPassword, open, onOpenChange }: PairDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("pair.send")}</DialogTitle>
        </DialogHeader>
        {open && (
          <PairSendPanel
            link={link}
            hasPassword={hasPassword}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
