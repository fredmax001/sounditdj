import React from 'react'
import ExportScreen from '../ui/screens/ExportScreen'
import SubscriptionGate from '@components/SubscriptionGate'

export default function ExportView(props) {
  return (
    <SubscriptionGate featureName="DJ Export & USB Sync">
      <ExportScreen {...props} />
    </SubscriptionGate>
  )
}
