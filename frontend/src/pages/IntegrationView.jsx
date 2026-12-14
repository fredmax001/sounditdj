import React from 'react'
import IntegrationsScreen from '../ui/screens/IntegrationsScreen'

export default function IntegrationView({ activeSubItem }) {
  return <IntegrationsScreen initialTab={activeSubItem} />
}
