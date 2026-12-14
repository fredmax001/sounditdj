import React from 'react'
import ToolsScreen from '../ui/screens/ToolsScreen'
import SubscriptionGate from '@components/SubscriptionGate'

export default function ToolsView({ activeSubItem }) {
  return (
    <SubscriptionGate featureName="Audio Converter & DJ Tools">
      <ToolsScreen initialTab={activeSubItem} />
    </SubscriptionGate>
  )
}
