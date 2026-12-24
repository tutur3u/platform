import { Image } from 'react-native';
import { useStrings } from '../l10n/context';

/** The center's wordmark in one color, read out as the app's name. */
export function Wordmark(props: { height: number; color: string }) {
  const { t } = useStrings();
  const { height, color } = props;
  return (
    <Image
      source={require('../../assets/wordmark.png')}
      accessible
      accessibilityRole="header"
      accessibilityLabel={t('appName')}
      resizeMode="contain"
      style={{ height, width: (height * 861) / 265, tintColor: color }}
    />
  );
}
