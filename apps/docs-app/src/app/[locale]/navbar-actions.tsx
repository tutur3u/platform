import { createNavbarActions } from '@tuturuuu/satellite/create-navbar-actions';
import { TTR_URL } from '@/constants/common';
import { UserNav } from './user-nav';

export default createNavbarActions(UserNav, { webAppUrl: TTR_URL });
