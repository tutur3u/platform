import { type Relationship, RELATIONSHIPS } from '../../profile/types';
import { useI18n } from '../i18n';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** What an organization is to the person. */
export function OrganizationRelationship({ id, value, onChange }: { id: string; value: Relationship; onChange: (value: Relationship) => void }) {
  const { t } = useI18n();
  return (
    <Select value={value} onValueChange={(next) => onChange(next as Relationship)}>
      <SelectTrigger id={id} className="w-full"><SelectValue placeholder={t('org.relationship')} /></SelectTrigger>
      <SelectContent>{RELATIONSHIPS.map((item) => <SelectItem key={item} value={item}>{t(`org.relationship.${item}`)}</SelectItem>)}</SelectContent>
    </Select>
  );
}
