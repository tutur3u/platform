import React, { useEffect } from 'react';
import { type ModalProps, Modal as NativeModal } from 'react-native';

let open = 0;

/** Whether something covers the page, which then takes no gesture. */
export const isModalOpen = () => open > 0;

/** React Native's Modal, counted while it is open. */
export function Modal(props: ModalProps) {
  const { visible = true } = props;
  useEffect(() => {
    if (!visible) return;
    open++;
    return () => {
      open--;
    };
  }, [visible]);
  return <NativeModal {...props} />;
}
