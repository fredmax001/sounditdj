import React from 'react'
import SettingsScreen from '../ui/screens/SettingsScreen'

export default function SettingsView({ activeSubItem = 'account' }) {
  return <SettingsScreen initialSection={activeSubItem} />
}
